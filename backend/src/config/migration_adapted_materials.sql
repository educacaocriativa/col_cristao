-- Biblioteca de Materiais Adaptados: coleção → livro → lição → um PDF por tipo
-- de adaptação. Cada coleção só aparece nas unidades liberadas.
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
