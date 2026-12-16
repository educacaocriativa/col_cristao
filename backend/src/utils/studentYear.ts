import { query } from '../config/database';

/** Anos letivos em que o aluno tem notas ou chamadas, do mais recente para o mais antigo. */
export async function studentYears(studentId: string): Promise<number[]> {
  const r = await query(
    `SELECT ay.year FROM grades g JOIN academic_years ay ON ay.id = g.academic_year_id
     WHERE g.student_id = $1
     UNION
     SELECT ay.year FROM attendance_records ar
     JOIN attendance a ON a.id = ar.attendance_id
     JOIN classes c ON c.id = a.class_id
     JOIN academic_years ay ON ay.id = c.academic_year_id
     WHERE ar.student_id = $1
     ORDER BY year DESC`,
    [studentId]
  );
  return r.rows.map((row) => Number(row.year));
}

/** Ano pedido em ?year= (se o aluno tiver dados nele) ou o mais recente. Sem dados → null. */
export async function pickStudentYear(studentId: string, raw: unknown): Promise<number | null> {
  const years = await studentYears(studentId);
  const asked = Number(raw);
  return years.includes(asked) ? asked : years[0] ?? null;
}

/**
 * Subconsulta SQL: notas do aluno num ano letivo, uma por disciplina e bimestre.
 * Se ele trocou de turma no meio do ano, vale a nota da turma em que está agora.
 */
export const studentGradesSql = (student: string, year: string) =>
  `SELECT DISTINCT ON (g.subject_id, g.bimester) g.*
   FROM grades g
   JOIN academic_years ay ON ay.id = g.academic_year_id
   JOIN classes c ON c.id = g.class_id
   LEFT JOIN class_students cs ON cs.class_id = g.class_id AND cs.student_id = g.student_id AND cs.active = true
   WHERE g.student_id = ${student} AND ay.year = ${year}::int
   ORDER BY g.subject_id, g.bimester, (cs.student_id IS NOT NULL AND c.active) DESC,
            (cs.student_id IS NOT NULL) DESC, g.updated_at DESC`;
