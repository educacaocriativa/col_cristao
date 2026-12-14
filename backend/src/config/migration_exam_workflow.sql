-- Construtor de provas (fase 4): aprovação da coordenação antes de imprimir.
-- A direção liga ou desliga por unidade. Uma etapa: rascunho → aguardando
-- aprovação → aprovada (ou devolvida, com comentário).

ALTER TABLE schools ADD COLUMN IF NOT EXISTS exam_approval_required BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE school_exams ADD COLUMN IF NOT EXISTS status VARCHAR(20) NOT NULL DEFAULT 'draft';
ALTER TABLE school_exams ADD COLUMN IF NOT EXISTS approved_version INTEGER;
ALTER TABLE school_exams ADD COLUMN IF NOT EXISTS status_at TIMESTAMPTZ;
ALTER TABLE school_exams ADD COLUMN IF NOT EXISTS status_by UUID REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE school_exams ADD COLUMN IF NOT EXISTS status_comment TEXT;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'school_exams_status_check') THEN
    ALTER TABLE school_exams ADD CONSTRAINT school_exams_status_check CHECK (status IN ('draft', 'pending', 'approved', 'returned'));
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS idx_school_exams_pending ON school_exams (school_id) WHERE status = 'pending';

-- Histórico: quem enviou, aprovou, devolveu (e o comentário).
CREATE TABLE IF NOT EXISTS school_exam_events (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  exam_id UUID NOT NULL REFERENCES school_exams(id) ON DELETE CASCADE,
  actor_id UUID REFERENCES users(id) ON DELETE SET NULL,
  action VARCHAR(20) NOT NULL CHECK (action IN ('submitted', 'cancelled', 'approved', 'returned', 'reopened')),
  comment TEXT,
  version INTEGER,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_school_exam_events_exam ON school_exam_events (exam_id, created_at);

-- Versões adaptadas sem o nome do aluno no título (o título vira o nome do PDF
-- e circula por WhatsApp/e-mail). Só renomeia títulos que ainda têm o nome.
UPDATE school_exams a
   SET title = left(b.title || ' — versão adaptada ' || x.n, 200)
  FROM (SELECT id, row_number() OVER (PARTITION BY base_exam_id ORDER BY created_at, id) AS n
          FROM school_exams WHERE base_exam_id IS NOT NULL) x,
       school_exams b, users st
 WHERE a.id = x.id AND b.id = a.base_exam_id AND st.id = a.adapted_for_student_id
   AND position(st.name IN a.title) > 0;
