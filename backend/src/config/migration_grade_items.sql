-- Avaliações do professor (prova, trabalho, expedição...) e as notas de cada aluno.
-- A nota do bimestre no boletim (tabela grades) é a SOMA dos pontos destas
-- avaliações, por turma + disciplina + bimestre (máximo 100 pontos).
-- Pode rodar mais de uma vez.

CREATE TABLE IF NOT EXISTS grade_items (
  id               UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  class_id         UUID NOT NULL REFERENCES classes(id),
  subject_id       UUID NOT NULL REFERENCES subjects(id),
  bimester         INTEGER NOT NULL CHECK (bimester BETWEEN 1 AND 4),
  academic_year_id UUID REFERENCES academic_years(id),
  item_type        VARCHAR(20) NOT NULL DEFAULT 'sala' CHECK (item_type IN ('sala', 'expedicao')),
  name             VARCHAR(200) NOT NULL,
  date             DATE,
  content          TEXT,
  max_score        DOUBLE PRECISION NOT NULL CHECK (max_score > 0 AND max_score <= 100),
  max_coins        INTEGER NOT NULL DEFAULT 0 CHECK (max_coins >= 0),
  activity_id      UUID REFERENCES activities(id) ON DELETE SET NULL,
  created_by       UUID REFERENCES users(id),
  created_at       TIMESTAMPTZ DEFAULT NOW(),
  updated_at       TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_grade_items_class_subject_bim
  ON grade_items (class_id, subject_id, bimester);
CREATE INDEX IF NOT EXISTS idx_grade_items_activity ON grade_items (activity_id);

CREATE TABLE IF NOT EXISTS grade_item_scores (
  id         UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  item_id    UUID NOT NULL REFERENCES grade_items(id) ON DELETE CASCADE,
  student_id UUID NOT NULL REFERENCES users(id),
  score      DOUBLE PRECISION CHECK (score >= 0),
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE (item_id, student_id)
);
