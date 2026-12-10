-- Índices nas colunas mais consultadas (busca por turma, aluno, expedição...).
-- Não mudam o funcionamento: só evitam que telas como Chamada, Notas, Boletim
-- e o painel do aluno fiquem lentas conforme as tabelas crescem ao longo do ano.
-- Pode rodar mais de uma vez (IF NOT EXISTS).

-- Turmas e vínculos
CREATE INDEX IF NOT EXISTS idx_class_students_student      ON class_students (student_id);
CREATE INDEX IF NOT EXISTS idx_class_subjects_teacher      ON class_subjects (teacher_id);
CREATE INDEX IF NOT EXISTS idx_class_subjects_subject      ON class_subjects (subject_id);
CREATE INDEX IF NOT EXISTS idx_class_teachers_teacher      ON class_teachers (teacher_id);

-- Chamada e diário
CREATE INDEX IF NOT EXISTS idx_attendance_class_date       ON attendance (class_id, date);
CREATE INDEX IF NOT EXISTS idx_attendance_records_student  ON attendance_records (student_id);
CREATE INDEX IF NOT EXISTS idx_pedagogical_diary_class     ON pedagogical_diary (class_id);

-- Notas
CREATE INDEX IF NOT EXISTS idx_grades_class                ON grades (class_id);
CREATE INDEX IF NOT EXISTS idx_grade_item_scores_student   ON grade_item_scores (student_id);

-- Expedições e questões
CREATE INDEX IF NOT EXISTS idx_activities_school           ON activities (school_id);
CREATE INDEX IF NOT EXISTS idx_activities_creator          ON activities (creator_id);
CREATE INDEX IF NOT EXISTS idx_activity_questions_question ON activity_questions (question_id);
CREATE INDEX IF NOT EXISTS idx_question_alternatives_q     ON question_alternatives (question_id);
CREATE INDEX IF NOT EXISTS idx_activity_results_student    ON activity_results (student_id);
CREATE INDEX IF NOT EXISTS idx_student_responses_student   ON student_responses (student_id);
CREATE INDEX IF NOT EXISTS idx_student_responses_question  ON student_responses (question_id);

-- Trilhas, materiais, canal, moedas e loja
CREATE INDEX IF NOT EXISTS idx_learning_trails_class       ON learning_trails (class_id);
CREATE INDEX IF NOT EXISTS idx_trail_completions_student   ON trail_step_completions (student_id);
CREATE INDEX IF NOT EXISTS idx_materials_school            ON materials (school_id);
CREATE INDEX IF NOT EXISTS idx_social_posts_class          ON social_posts (class_id);
CREATE INDEX IF NOT EXISTS idx_social_comments_post        ON social_comments (post_id);
CREATE INDEX IF NOT EXISTS idx_coin_transactions_user      ON coin_transactions (user_id);
CREATE INDEX IF NOT EXISTS idx_store_purchases_student     ON store_purchases (student_id);

-- Comunicados e calendário
CREATE INDEX IF NOT EXISTS idx_announcements_school        ON announcements (school_id);
CREATE INDEX IF NOT EXISTS idx_calendar_events_school      ON calendar_events (school_id);
