-- Construtor de provas (fase 1): a prova em papel montada pelo professor.
-- As questões ficam em JSONB, no mesmo formato do SuperPro (multiple_choice,
-- true_false, short_answer, discursive, complete, multiple_questions).
CREATE TABLE IF NOT EXISTS school_exams (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  school_id UUID NOT NULL REFERENCES schools(id),
  creator_id UUID REFERENCES users(id) ON DELETE SET NULL,
  title VARCHAR(200) NOT NULL,
  subject_id UUID NOT NULL REFERENCES subjects(id),
  grade_level_id UUID NOT NULL REFERENCES grade_levels(id),
  class_id UUID REFERENCES classes(id) ON DELETE SET NULL,
  exam_date DATE,
  instructions TEXT NOT NULL DEFAULT '',
  questions JSONB NOT NULL DEFAULT '[]'::jsonb,
  version INTEGER NOT NULL DEFAULT 1,
  updated_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_school_exams_school ON school_exams (school_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_school_exams_creator ON school_exams (creator_id);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trigger_school_exams_updated') THEN
    CREATE TRIGGER trigger_school_exams_updated BEFORE UPDATE ON school_exams FOR EACH ROW EXECUTE FUNCTION update_updated_at();
  END IF;
END $$;
