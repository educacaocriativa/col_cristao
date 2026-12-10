-- Grade horária semanal de cada turma (Cronograma).
-- Uma aula por célula: turma + dia da semana + horário.
CREATE TABLE IF NOT EXISTS schedule_slots (
  id               UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  class_id         UUID NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
  academic_year_id UUID REFERENCES academic_years(id),
  subject_id       UUID NOT NULL REFERENCES subjects(id),
  teacher_id       UUID REFERENCES users(id) ON DELETE SET NULL,
  day_of_week      SMALLINT NOT NULL CHECK (day_of_week BETWEEN 1 AND 6),  -- 1 = segunda ... 6 = sábado
  period           SMALLINT NOT NULL CHECK (period BETWEEN 1 AND 10),      -- 1ª aula, 2ª aula...
  created_at       TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE (class_id, day_of_week, period)
);

CREATE INDEX IF NOT EXISTS idx_schedule_slots_teacher ON schedule_slots(teacher_id);
