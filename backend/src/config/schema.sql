-- ============================================================
-- PLATAFORMA COLÉGIO CRISTÃO - Schema do Banco de Dados
-- Nomenclatura: Expedição Espacial
-- ============================================================

-- Extensões
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pg_trgm"; -- busca por texto

-- ============================================================
-- ESCOLAS (Bases Orbitais)
-- ============================================================
CREATE TABLE schools (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  name VARCHAR(255) NOT NULL,
  address TEXT NOT NULL,
  city VARCHAR(100) NOT NULL,
  state VARCHAR(2) NOT NULL,
  zip_code VARCHAR(10),
  manager_name VARCHAR(255) NOT NULL,
  manager_whatsapp VARCHAR(20) NOT NULL,
  manager_email VARCHAR(255) NOT NULL UNIQUE,
  manager_cpf VARCHAR(14) NOT NULL UNIQUE,
  active BOOLEAN DEFAULT true,
  deleted_at TIMESTAMPTZ, -- soft delete
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- ============================================================
-- USUÁRIOS
-- ============================================================
CREATE TABLE users (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  school_id UUID REFERENCES schools(id) ON DELETE SET NULL,
  name VARCHAR(255) NOT NULL,
  email VARCHAR(255) UNIQUE,
  password_hash VARCHAR(255) NOT NULL,
  role VARCHAR(20) NOT NULL CHECK (role IN ('super_admin','admin','pedagogico','professor','aluno','pais')),
  cpf VARCHAR(14),
  whatsapp VARCHAR(20),
  profile_code VARCHAR(20) UNIQUE, -- código gerado automaticamente (ADM25001, PRO25001, etc)
  active BOOLEAN DEFAULT true,
  last_login TIMESTAMPTZ,
  deleted_at TIMESTAMPTZ, -- soft delete
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX idx_users_email ON users(email);
CREATE INDEX idx_users_school ON users(school_id);
CREATE INDEX idx_users_role ON users(role);
CREATE INDEX idx_users_profile_code ON users(profile_code);

-- ============================================================
-- PERFIL DO ESTUDANTE (Cosmonautas) - dados completos
-- ============================================================
CREATE TABLE student_profiles (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  school_id UUID NOT NULL REFERENCES schools(id),
  full_name VARCHAR(255) NOT NULL,
  cpf VARCHAR(14) UNIQUE,
  rg VARCHAR(20),
  birth_date DATE,
  -- Endereço
  address TEXT,
  address_number VARCHAR(20),
  address_complement VARCHAR(100),
  neighborhood VARCHAR(100),
  city VARCHAR(100),
  state VARCHAR(2),
  zip_code VARCHAR(10),
  -- Matrículas
  internal_enrollment VARCHAR(50),   -- Nº interno de matrícula
  sere_enrollment VARCHAR(50),       -- Nº matrícula SERE
  -- Família
  mother_name VARCHAR(255),
  mother_email VARCHAR(255),
  mother_whatsapp VARCHAR(20),
  father_name VARCHAR(255),
  father_email VARCHAR(255),
  father_whatsapp VARCHAR(20),
  -- Contato do estudante
  student_email VARCHAR(255),
  student_whatsapp VARCHAR(20),
  -- Status
  active BOOLEAN DEFAULT true,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- ============================================================
-- ANO LETIVO
-- ============================================================
CREATE TABLE academic_years (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  school_id UUID NOT NULL REFERENCES schools(id),
  year INTEGER NOT NULL,
  start_date DATE NOT NULL,
  end_date DATE NOT NULL,
  active BOOLEAN DEFAULT true,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- ============================================================
-- SEGMENTOS / ANOS ESCOLARES
-- ============================================================
CREATE TABLE grade_levels (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  name VARCHAR(100) NOT NULL,      -- Ex: "4º Ano", "1ª Série EM"
  order_index INTEGER NOT NULL,    -- Para ordenação
  segment VARCHAR(50) NOT NULL,
  max_alternatives INTEGER NOT NULL DEFAULT 4 -- 4 para fund., 5 para EM
);

-- Inserir anos escolares padrão
INSERT INTO grade_levels (name, order_index, segment, max_alternatives) VALUES
('1º Ano', 1, 'fundamental_i', 4),
('2º Ano', 2, 'fundamental_i', 4),
('3º Ano', 3, 'fundamental_i', 4),
('4º Ano', 4, 'fundamental_i', 4),
('5º Ano', 5, 'fundamental_i', 4),
('6º Ano', 6, 'fundamental_ii', 4),
('7º Ano', 7, 'fundamental_ii', 4),
('8º Ano', 8, 'fundamental_ii', 4),
('9º Ano', 9, 'fundamental_ii', 4),
('1ª Série', 10, 'medio', 5),
('2ª Série', 11, 'medio', 5),
('3ª Série', 12, 'medio', 5);

-- ============================================================
-- TURMAS (Módulos)
-- ============================================================
CREATE TABLE classes (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  school_id UUID NOT NULL REFERENCES schools(id),
  academic_year_id UUID NOT NULL REFERENCES academic_years(id),
  grade_level_id UUID NOT NULL REFERENCES grade_levels(id),
  name VARCHAR(100) NOT NULL,      -- Ex: "Cativante", "Destemido"
  full_name VARCHAR(200),          -- Ex: "4º Ano | Cativante" (gerado)
  shift VARCHAR(20) CHECK (shift IN ('manha','tarde','noturno','integral')),
  active BOOLEAN DEFAULT true,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX idx_classes_school ON classes(school_id);

-- ============================================================
-- DISCIPLINAS (Missões)
-- ============================================================
CREATE TABLE subjects (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  school_id UUID NOT NULL REFERENCES schools(id),
  name VARCHAR(150) NOT NULL,      -- Ex: "Matemática", "Língua Portuguesa"
  code VARCHAR(20),
  color VARCHAR(7),                -- Cor hex para identificação visual
  icon VARCHAR(50),
  active BOOLEAN DEFAULT true,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- ============================================================
-- PROFESSORES POR TURMA E DISCIPLINA (Pilotos)
-- ============================================================
CREATE TABLE class_subjects (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  class_id UUID NOT NULL REFERENCES classes(id),
  subject_id UUID NOT NULL REFERENCES subjects(id),
  teacher_id UUID REFERENCES users(id),
  schedule JSONB,  -- { "monday": "08:00-09:00", "wednesday": "08:00-09:00" }
  workload_hours INTEGER,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(class_id, subject_id, teacher_id)
);

-- ============================================================
-- ESTUDANTES POR TURMA
-- ============================================================
CREATE TABLE class_students (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  class_id UUID NOT NULL REFERENCES classes(id),
  student_id UUID NOT NULL REFERENCES users(id),
  enrolled_at TIMESTAMPTZ DEFAULT NOW(),
  active BOOLEAN DEFAULT true,
  UNIQUE(class_id, student_id)
);

-- ============================================================
-- PEDAGÓGICO POR TURMA
-- ============================================================
CREATE TABLE class_pedagogico (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  class_id UUID NOT NULL REFERENCES classes(id),
  pedagogico_id UUID NOT NULL REFERENCES users(id),
  created_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(class_id, pedagogico_id)
);

-- ============================================================
-- HABILIDADES BNCC
-- ============================================================
CREATE TABLE bncc_skills (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  code VARCHAR(20) NOT NULL,       -- Ex: EF04MA01
  description TEXT NOT NULL,
  subject_area VARCHAR(100),
  grade_level VARCHAR(50),
  component VARCHAR(150),
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX idx_bncc_code ON bncc_skills(code);
CREATE INDEX idx_bncc_subject ON bncc_skills(subject_area);

-- ============================================================
-- BANCO DE QUESTÕES (Biblioteca Galáctica)
-- ============================================================
CREATE TABLE questions (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  school_id UUID REFERENCES schools(id),  -- NULL = questão compartilhada em rede
  creator_id UUID NOT NULL REFERENCES users(id),
  subject_id UUID REFERENCES subjects(id),
  grade_level_id UUID REFERENCES grade_levels(id),
  bncc_skill_id UUID REFERENCES bncc_skills(id),
  -- Metadados
  question_type VARCHAR(30) NOT NULL CHECK (question_type IN (
    'multipla_escolha','verdadeiro_falso','ligar','arrastar','selecionar_imagem'
  )),
  difficulty VARCHAR(10) DEFAULT 'medio' CHECK (difficulty IN ('facil','medio','dificil')),
  difficulty_dynamic FLOAT DEFAULT 0.5,  -- Calculado pelo TRI (0=fácil, 1=difícil)
  bloom_level VARCHAR(30),               -- remembering, understanding, applying, analyzing, evaluating, creating
  -- Conteúdo
  context TEXT,                          -- Texto/enunciado base (contextualização)
  command TEXT NOT NULL,                 -- Comando da questão
  media_urls JSONB DEFAULT '[]',         -- [ { type: "image", url: "..." } ]
  -- TRI params
  tri_difficulty FLOAT,                  -- Parâmetro b (dificuldade)
  tri_discrimination FLOAT,             -- Parâmetro a (discriminação)
  tri_guessing FLOAT,                    -- Parâmetro c (chute)
  times_applied INTEGER DEFAULT 0,
  times_correct INTEGER DEFAULT 0,
  is_shared BOOLEAN DEFAULT false,       -- Compartilhada com toda a rede
  ai_generated BOOLEAN DEFAULT false,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX idx_questions_subject ON questions(subject_id);
CREATE INDEX idx_questions_grade ON questions(grade_level_id);
CREATE INDEX idx_questions_bncc ON questions(bncc_skill_id);

-- ============================================================
-- ALTERNATIVAS DAS QUESTÕES
-- ============================================================
CREATE TABLE question_alternatives (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  question_id UUID NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
  label CHAR(1) NOT NULL,       -- A, B, C, D, E
  text TEXT,
  media_url TEXT,
  is_correct BOOLEAN DEFAULT false,
  partial_score FLOAT DEFAULT 0, -- 0, 0.25, 0.5, 0.75, 1.0
  explanation TEXT,              -- Explicação do erro/acerto
  order_index INTEGER NOT NULL,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- ============================================================
-- ATIVIDADES / PROVAS (Expedições)
-- ============================================================
CREATE TABLE activities (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  school_id UUID NOT NULL REFERENCES schools(id),
  class_id UUID REFERENCES classes(id),
  subject_id UUID NOT NULL REFERENCES subjects(id),
  creator_id UUID NOT NULL REFERENCES users(id),  -- Prof ou Pedagógico
  grade_level_id UUID REFERENCES grade_levels(id),
  -- Identificação
  title VARCHAR(255) NOT NULL,
  description TEXT,
  activity_type VARCHAR(30) NOT NULL CHECK (activity_type IN (
    'atividade','prova','simulado','tarefa','leitura'
  )),
  -- Bimestre
  bimester INTEGER CHECK (bimester BETWEEN 1 AND 4),
  academic_year_id UUID REFERENCES academic_years(id),
  -- Configuração
  max_score FLOAT DEFAULT 100,
  weight FLOAT DEFAULT 1.0,
  time_limit_minutes INTEGER,     -- NULL = sem limite
  available_from TIMESTAMPTZ,
  available_until TIMESTAMPTZ,
  -- Flags
  use_tri BOOLEAN DEFAULT true,
  coins_reward INTEGER DEFAULT 0,
  randomize_questions BOOLEAN DEFAULT false,
  show_feedback_immediately BOOLEAN DEFAULT false,
  published BOOLEAN DEFAULT false,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX idx_activities_class ON activities(class_id);
CREATE INDEX idx_activities_subject ON activities(subject_id);

-- ============================================================
-- QUESTÕES POR ATIVIDADE
-- ============================================================
CREATE TABLE activity_questions (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  activity_id UUID NOT NULL REFERENCES activities(id) ON DELETE CASCADE,
  question_id UUID NOT NULL REFERENCES questions(id),
  order_index INTEGER NOT NULL,
  score FLOAT DEFAULT 1.0,
  UNIQUE(activity_id, question_id)
);

-- ============================================================
-- RESPOSTAS DOS ESTUDANTES
-- ============================================================
CREATE TABLE student_responses (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  activity_id UUID NOT NULL REFERENCES activities(id),
  student_id UUID NOT NULL REFERENCES users(id),
  question_id UUID NOT NULL REFERENCES questions(id),
  alternative_id UUID REFERENCES question_alternatives(id),
  text_response TEXT,
  is_correct BOOLEAN,
  raw_score FLOAT,
  tri_adjusted_score FLOAT,       -- Nota após ajuste TRI
  response_time_seconds INTEGER,
  answered_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(activity_id, student_id, question_id)
);

-- ============================================================
-- RESULTADOS DE ATIVIDADE (sumário por estudante)
-- ============================================================
CREATE TABLE activity_results (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  activity_id UUID NOT NULL REFERENCES activities(id),
  student_id UUID NOT NULL REFERENCES users(id),
  started_at TIMESTAMPTZ,
  finished_at TIMESTAMPTZ,
  raw_score FLOAT,
  final_score FLOAT,              -- Após TRI
  tri_theta FLOAT,                -- Habilidade estimada pelo TRI
  attempt_number INTEGER DEFAULT 1,
  status VARCHAR(20) DEFAULT 'pending' CHECK (status IN ('pending','in_progress','completed','late')),
  UNIQUE(activity_id, student_id)
);

-- ============================================================
-- NOTAS BIMESTRAIS
-- ============================================================
CREATE TABLE grades (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  student_id UUID NOT NULL REFERENCES users(id),
  class_id UUID NOT NULL REFERENCES classes(id),
  subject_id UUID NOT NULL REFERENCES subjects(id),
  academic_year_id UUID NOT NULL REFERENCES academic_years(id),
  bimester INTEGER NOT NULL CHECK (bimester BETWEEN 1 AND 4),
  score FLOAT CHECK (score BETWEEN 0 AND 100),
  recovery_score FLOAT CHECK (recovery_score BETWEEN 0 AND 100),
  final_score FLOAT,              -- Calculado
  notes TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(student_id, class_id, subject_id, academic_year_id, bimester)
);

-- ============================================================
-- CHAMADA (Attendance)
-- ============================================================
CREATE TABLE attendance (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  class_id UUID NOT NULL REFERENCES classes(id),
  subject_id UUID NOT NULL REFERENCES subjects(id),
  teacher_id UUID NOT NULL REFERENCES users(id),
  date DATE NOT NULL,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE attendance_records (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  attendance_id UUID NOT NULL REFERENCES attendance(id) ON DELETE CASCADE,
  student_id UUID NOT NULL REFERENCES users(id),
  status VARCHAR(20) NOT NULL CHECK (status IN ('presente','falta','justificada')),
  note TEXT,
  UNIQUE(attendance_id, student_id)
);

-- ============================================================
-- DIÁRIO PEDAGÓGICO
-- ============================================================
CREATE TABLE pedagogical_diary (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  teacher_id UUID NOT NULL REFERENCES users(id),
  class_id UUID NOT NULL REFERENCES classes(id),
  subject_id UUID NOT NULL REFERENCES subjects(id),
  date DATE NOT NULL,
  content TEXT NOT NULL,
  objectives TEXT,
  methodology TEXT,
  resources TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- ============================================================
-- CALENDÁRIO ESCOLAR (Mapa de Rota)
-- ============================================================
CREATE TABLE calendar_events (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  school_id UUID NOT NULL REFERENCES schools(id),
  class_id UUID REFERENCES classes(id),         -- NULL = evento da escola toda
  creator_id UUID NOT NULL REFERENCES users(id),
  title VARCHAR(255) NOT NULL,
  description TEXT,
  event_type VARCHAR(30) CHECK (event_type IN (
    'aula','feriado','evento','prova','atividade','reuniao','recesso','outro'
  )),
  start_datetime TIMESTAMPTZ NOT NULL,
  end_datetime TIMESTAMPTZ,
  all_day BOOLEAN DEFAULT false,
  color VARCHAR(7),
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- ============================================================
-- COMUNICADOS
-- ============================================================
CREATE TABLE announcements (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  school_id UUID NOT NULL REFERENCES schools(id),
  class_id UUID REFERENCES classes(id),         -- NULL = para toda escola
  creator_id UUID NOT NULL REFERENCES users(id),
  title VARCHAR(255) NOT NULL,
  content TEXT NOT NULL,
  attachment_urls JSONB DEFAULT '[]',
  priority VARCHAR(20) DEFAULT 'normal' CHECK (priority IN ('normal','urgente','informativo')),
  published BOOLEAN DEFAULT true,
  published_at TIMESTAMPTZ DEFAULT NOW(),
  expires_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- ============================================================
-- REDE SOCIAL (Canal de Comunicação)
-- ============================================================
CREATE TABLE social_posts (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  class_id UUID NOT NULL REFERENCES classes(id),
  author_id UUID NOT NULL REFERENCES users(id),
  content TEXT NOT NULL,
  media_urls JSONB DEFAULT '[]',
  status VARCHAR(20) DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','blacklisted')),
  reviewed_by UUID REFERENCES users(id),
  reviewed_at TIMESTAMPTZ,
  rejection_reason TEXT,
  likes_count INTEGER DEFAULT 0,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE social_comments (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  post_id UUID NOT NULL REFERENCES social_posts(id) ON DELETE CASCADE,
  author_id UUID NOT NULL REFERENCES users(id),
  content TEXT NOT NULL,
  status VARCHAR(20) DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  reviewed_by UUID REFERENCES users(id),
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Blacklist da rede social
CREATE TABLE social_blacklist (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID NOT NULL REFERENCES users(id),
  class_id UUID REFERENCES classes(id),
  reason TEXT,
  blocked_by UUID NOT NULL REFERENCES users(id),
  blocked_at TIMESTAMPTZ DEFAULT NOW(),
  active BOOLEAN DEFAULT true
);

-- ============================================================
-- MATERIAIS (Videoaulas / PDFs)
-- ============================================================
CREATE TABLE materials (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  school_id UUID NOT NULL REFERENCES schools(id),
  class_id UUID REFERENCES classes(id),
  subject_id UUID NOT NULL REFERENCES subjects(id),
  creator_id UUID NOT NULL REFERENCES users(id),
  title VARCHAR(255) NOT NULL,
  description TEXT,
  material_type VARCHAR(20) CHECK (material_type IN ('video','pdf','link','imagem','audio')),
  -- Para vídeos Vimeo
  vimeo_id VARCHAR(50),
  vimeo_url TEXT,
  -- Para outros arquivos
  file_url TEXT,
  s3_key TEXT,
  file_size_bytes BIGINT,
  -- Organização
  grade_level_id UUID REFERENCES grade_levels(id),
  bimester INTEGER CHECK (bimester BETWEEN 1 AND 4),
  published BOOLEAN DEFAULT true,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX idx_materials_subject ON materials(subject_id);
CREATE INDEX idx_materials_class ON materials(class_id);

-- ============================================================
-- NOTIFICAÇÕES
-- ============================================================
CREATE TABLE notifications (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title VARCHAR(255) NOT NULL,
  message TEXT NOT NULL,
  type VARCHAR(30),   -- 'atividade', 'nota', 'comunicado', 'chamada', 'social'
  reference_id UUID,  -- ID da entidade relacionada
  read BOOLEAN DEFAULT false,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX idx_notifications_user ON notifications(user_id, read);

-- ============================================================
-- ANÁLISE DE DESEMPENHO (IA)
-- ============================================================
CREATE TABLE ai_performance_reports (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  student_id UUID NOT NULL REFERENCES users(id),
  class_id UUID NOT NULL REFERENCES classes(id),
  subject_id UUID REFERENCES subjects(id),
  academic_year_id UUID NOT NULL REFERENCES academic_years(id),
  bimester INTEGER,
  report_data JSONB NOT NULL,     -- Dados completos do relatório IA
  recommendations JSONB,          -- Recomendações personalizadas
  generated_at TIMESTAMPTZ DEFAULT NOW()
);

-- ============================================================
-- TRIGGERS para updated_at
-- ============================================================
CREATE OR REPLACE FUNCTION update_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trigger_schools_updated BEFORE UPDATE ON schools FOR EACH ROW EXECUTE FUNCTION update_updated_at();
CREATE TRIGGER trigger_users_updated BEFORE UPDATE ON users FOR EACH ROW EXECUTE FUNCTION update_updated_at();
CREATE TRIGGER trigger_student_profiles_updated BEFORE UPDATE ON student_profiles FOR EACH ROW EXECUTE FUNCTION update_updated_at();
CREATE TRIGGER trigger_questions_updated BEFORE UPDATE ON questions FOR EACH ROW EXECUTE FUNCTION update_updated_at();
CREATE TRIGGER trigger_activities_updated BEFORE UPDATE ON activities FOR EACH ROW EXECUTE FUNCTION update_updated_at();
CREATE TRIGGER trigger_grades_updated BEFORE UPDATE ON grades FOR EACH ROW EXECUTE FUNCTION update_updated_at();

-- ============================================================
-- LIVROS — biblioteca de PDFs por unidade/ano/perfil
-- ============================================================
CREATE TABLE book_collections (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  name VARCHAR(255) NOT NULL,
  subject VARCHAR(150),
  for_aluno BOOLEAN DEFAULT false,
  for_professor BOOLEAN DEFAULT false,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX idx_book_collections_deleted_at ON book_collections(deleted_at);

CREATE TABLE books (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  collection_id UUID REFERENCES book_collections(id) ON DELETE CASCADE,
  name VARCHAR(255) NOT NULL,
  subject VARCHAR(150),
  file_path TEXT NOT NULL,
  file_size BIGINT,
  mime_type VARCHAR(100),
  for_aluno BOOLEAN DEFAULT false,
  for_professor BOOLEAN DEFAULT false,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX idx_books_collection_id ON books(collection_id);
CREATE INDEX idx_books_deleted_at ON books(deleted_at);

CREATE TABLE book_schools (
  book_id   UUID NOT NULL REFERENCES books(id)   ON DELETE CASCADE,
  school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  PRIMARY KEY (book_id, school_id)
);
CREATE INDEX idx_book_schools_school ON book_schools(school_id);

CREATE TABLE book_grade_levels (
  book_id        UUID NOT NULL REFERENCES books(id)        ON DELETE CASCADE,
  grade_level_id UUID NOT NULL REFERENCES grade_levels(id) ON DELETE CASCADE,
  PRIMARY KEY (book_id, grade_level_id)
);
CREATE INDEX idx_book_grade_levels_grade ON book_grade_levels(grade_level_id);

CREATE TRIGGER trigger_book_collections_updated BEFORE UPDATE ON book_collections FOR EACH ROW EXECUTE FUNCTION update_updated_at();
CREATE TRIGGER trigger_books_updated BEFORE UPDATE ON books FOR EACH ROW EXECUTE FUNCTION update_updated_at();

-- ============================================================
-- PROVAS EM PDF
-- ============================================================
CREATE TABLE exam_pdfs (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  name VARCHAR(255) NOT NULL,
  original_filename VARCHAR(255),
  file_path TEXT NOT NULL,
  file_size BIGINT,
  mime_type VARCHAR(100),
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX idx_exam_pdfs_name_trgm ON exam_pdfs USING gin (name gin_trgm_ops);
CREATE INDEX idx_exam_pdfs_deleted_at ON exam_pdfs(deleted_at);

CREATE TRIGGER trigger_exam_pdfs_updated BEFORE UPDATE ON exam_pdfs FOR EACH ROW EXECUTE FUNCTION update_updated_at();

-- ============================================================
-- PEI (PLANO EDUCACIONAL INDIVIDUALIZADO)
-- ============================================================
CREATE TABLE student_peis (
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

CREATE TRIGGER trigger_student_peis_updated BEFORE UPDATE ON student_peis FOR EACH ROW EXECUTE FUNCTION update_updated_at();

-- ============================================================
-- BIBLIOTECA DE MATERIAIS ADAPTADOS
-- ============================================================
CREATE TABLE IF NOT EXISTS adapted_collections (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  name VARCHAR(160) NOT NULL,
  active BOOLEAN NOT NULL DEFAULT true,
  cover_file TEXT,
  cover_type VARCHAR(30),
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_adapted_collections_name ON adapted_collections (lower(name));

CREATE TABLE IF NOT EXISTS adapted_collection_schools (
  collection_id UUID NOT NULL REFERENCES adapted_collections(id) ON DELETE CASCADE,
  school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  granted_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  PRIMARY KEY (collection_id, school_id)
);
CREATE INDEX IF NOT EXISTS idx_adapted_collection_schools_school ON adapted_collection_schools (school_id);

CREATE TABLE IF NOT EXISTS adapted_books (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  collection_id UUID NOT NULL REFERENCES adapted_collections(id) ON DELETE RESTRICT,
  grade VARCHAR(60) NOT NULL,
  title VARCHAR(200) NOT NULL,
  subject VARCHAR(120) NOT NULL DEFAULT '',
  active BOOLEAN NOT NULL DEFAULT true,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_adapted_books ON adapted_books (collection_id, grade, lower(title));

CREATE TABLE IF NOT EXISTS adapted_lessons (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  book_id UUID NOT NULL REFERENCES adapted_books(id) ON DELETE RESTRICT,
  name VARCHAR(200) NOT NULL,
  active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_adapted_lessons ON adapted_lessons (book_id, lower(name));

CREATE TABLE IF NOT EXISTS adapted_materials (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  lesson_id UUID NOT NULL REFERENCES adapted_lessons(id) ON DELETE RESTRICT,
  profile VARCHAR(120) NOT NULL,
  file_name TEXT NOT NULL UNIQUE,
  original_name VARCHAR(200) NOT NULL,
  size_bytes BIGINT NOT NULL,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  CONSTRAINT uq_adapted_materials_profile UNIQUE (lesson_id, profile)
);

DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['adapted_collections','adapted_books','adapted_lessons','adapted_materials'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trigger_' || t || '_updated') THEN
      EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION update_updated_at()', 'trigger_' || t || '_updated', t);
    END IF;
  END LOOP;
END $$;

-- ============================================================
-- CONSTRUTOR DE PROVAS
-- ============================================================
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

-- ============================================================
-- BANCO DE QUESTÕES DO CONSTRUTOR DE PROVAS
-- ============================================================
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

-- ── Prova adaptada pelo PEI (fase 3) ──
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

-- ── Aprovação da coordenação (fase 4) ──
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
