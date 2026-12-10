import { query } from '../config/database';

/**
 * Boletim: a nota do bimestre (tabela grades) é a SOMA dos pontos das
 * avaliações (grade_items) daquela turma + disciplina + bimestre.
 *  - avaliação de sala: nota lançada pelo professor (grade_item_scores);
 *  - expedição: nota da atividade online, convertida para o valor da avaliação.
 * Chamar sempre que avaliações ou notas mudarem. A recuperação (recovery_score)
 * lançada antes é mantida; a nota final é a maior entre a soma e a recuperação.
 */
export async function syncBimesterGrades(classId: string, subjectId: string, bimester: number): Promise<void> {
  const cls = await query(`SELECT academic_year_id FROM classes WHERE id = $1`, [classId]);
  const academicYearId = cls.rows[0]?.academic_year_id;
  if (!academicYearId) return;

  const totals = await query(
    `WITH itens AS (
       SELECT gi.id, gi.item_type, gi.max_score, gi.activity_id, a.max_score AS act_max
       FROM grade_items gi
       LEFT JOIN activities a ON a.id = gi.activity_id
       WHERE gi.class_id = $1 AND gi.subject_id = $2 AND gi.bimester = $3
     ),
     pontos AS (
       SELECT gis.student_id, gis.score AS pts
       FROM itens i JOIN grade_item_scores gis ON gis.item_id = i.id
       WHERE i.item_type = 'sala' AND gis.score IS NOT NULL
       UNION ALL
       SELECT ar.student_id, ar.final_score / NULLIF(COALESCE(i.act_max, 100), 0) * i.max_score
       FROM itens i JOIN activity_results ar ON ar.activity_id = i.activity_id
       WHERE i.item_type = 'expedicao' AND ar.final_score IS NOT NULL
     )
     SELECT student_id, LEAST(100, ROUND(SUM(pts)::numeric, 1))::float8 AS total
     FROM pontos GROUP BY student_id`,
    [classId, subjectId, bimester]
  );

  const withScore = totals.rows.map((r: { student_id: string }) => r.student_id);
  for (const r of totals.rows as { student_id: string; total: number }[]) {
    await query(
      `INSERT INTO grades (student_id, class_id, subject_id, academic_year_id, bimester, score, final_score)
       VALUES ($1, $2, $3, $4, $5, $6, $6)
       ON CONFLICT (student_id, class_id, subject_id, academic_year_id, bimester)
       DO UPDATE SET score = EXCLUDED.score,
                     final_score = GREATEST(EXCLUDED.score, COALESCE(grades.recovery_score, 0)),
                     updated_at = NOW()`,
      [r.student_id, classId, subjectId, academicYearId, bimester, r.total]
    );
  }

  // Quem não tem mais nenhuma nota nesse bimestre sai do boletim
  // (ex.: avaliação apagada), a não ser que tenha recuperação lançada.
  await query(
    `DELETE FROM grades
     WHERE class_id = $1 AND subject_id = $2 AND bimester = $3 AND academic_year_id = $4
       AND recovery_score IS NULL
       AND NOT (student_id = ANY($5::uuid[]))`,
    [classId, subjectId, bimester, academicYearId, withScore]
  );
}

/** Uma expedição foi concluída: atualiza o boletim das avaliações ligadas a ela. */
export async function syncGradesForActivity(activityId: string): Promise<void> {
  const items = await query(
    `SELECT DISTINCT class_id, subject_id, bimester FROM grade_items WHERE activity_id = $1`,
    [activityId]
  );
  for (const it of items.rows as { class_id: string; subject_id: string; bimester: number }[]) {
    await syncBimesterGrades(it.class_id, it.subject_id, it.bimester);
  }
}
