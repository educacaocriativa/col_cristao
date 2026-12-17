import { query } from '../config/database';
import type { AuthRequest } from '../middleware/auth';

type User = NonNullable<AuthRequest['user']>;

/**
 * Filhos de um responsável: alunos cujo e-mail da mãe ou do pai é o e-mail da conta.
 * O vínculo é sempre pelo e-mail cadastrado no perfil do aluno, e só vale dentro
 * da unidade do responsável (o e-mail digitado em outra unidade não dá acesso).
 */
export async function parentChildIds(parentEmail: string | null | undefined, schoolId: string | null | undefined): Promise<string[]> {
  if (!parentEmail || !schoolId) return [];
  const r = await query(
    `SELECT sp.user_id
     FROM student_profiles sp
     JOIN users u ON u.id = sp.user_id AND u.deleted_at IS NULL
     WHERE u.school_id = $2
       AND (LOWER(TRIM(sp.mother_email)) = LOWER(TRIM($1))
         OR LOWER(TRIM(sp.father_email)) = LOWER(TRIM($1)))`,
    [parentEmail, schoolId]
  );
  return r.rows.map((row) => row.user_id as string);
}

/**
 * Subconsulta SQL: turmas ativas em que o professor dá aula. Desativada a turma, ele
 * deixa de ver os dados dos alunos dela (notas, PEI).
 */
export const teacherClassesSql = (teacher: string) => `(
  SELECT tc.id FROM classes tc WHERE tc.active = true AND tc.id IN (
    SELECT class_id FROM class_teachers WHERE teacher_id = ${teacher}
    UNION SELECT class_id FROM class_subjects WHERE teacher_id = ${teacher}))`;

/** Quem pode ver os dados (notas, frequência, expedições) deste aluno? */
export async function canViewStudent(user: User, studentId: string): Promise<boolean> {
  switch (user.role) {
    case 'super_admin':
      return true;
    case 'aluno':
      return user.id === studentId;
    case 'pais':
      return (await parentChildIds(user.email, user.schoolId)).includes(studentId);
    case 'admin':
    case 'pedagogico': {
      const r = await query(`SELECT 1 FROM users WHERE id = $1 AND role = 'aluno' AND school_id = $2`, [studentId, user.schoolId]);
      return r.rows.length > 0;
    }
    case 'professor': {
      // Alunos (ativos) das turmas em que o professor dá aula
      const r = await query(
        `SELECT 1 FROM class_students cs
         WHERE cs.student_id = $1 AND cs.active = true AND cs.class_id IN ${teacherClassesSql('$2')}
         LIMIT 1`,
        [studentId, user.id]
      );
      return r.rows.length > 0;
    }
    default:
      return false;
  }
}

/**
 * Subconsulta SQL: turmas em que o aluno está agora. Turma desativada não conta —
 * ela sai das telas do aluno e do responsável. `student` é o parâmetro ($1, $2…).
 */
export const currentClassesSql = (student: string) =>
  `SELECT xs.class_id FROM class_students xs JOIN classes xc ON xc.id = xs.class_id AND xc.active = true
   WHERE xs.student_id = ${student} AND xs.active = true`;

/** Turmas ativas de um conjunto de alunos. */
async function classesOfStudents(studentIds: string[]): Promise<string[]> {
  if (!studentIds.length) return [];
  const r = await query(
    `SELECT DISTINCT cs.class_id FROM class_students cs JOIN classes c ON c.id = cs.class_id AND c.active = true
     WHERE cs.student_id = ANY($1::uuid[]) AND cs.active = true`,
    [studentIds]
  );
  return r.rows.map((row) => row.class_id as string);
}

/** Turmas que aluno (as próprias) ou responsável (as dos filhos) acompanham. */
export async function familyClassIds(user: User): Promise<string[]> {
  if (user.role === 'aluno') return classesOfStudents([user.id]);
  if (user.role === 'pais') return classesOfStudents(await parentChildIds(user.email, user.schoolId));
  return [];
}

/**
 * Expedições, trilhas e diário acompanham a disciplina: quem mexe é quem a leciona hoje,
 * mesmo que outra pessoa tenha criado. Sem turma, vale quem criou.
 * `t` é o alias da tabela (com class_id e subject_id) e `user`, o parâmetro do professor.
 */
export const teachesRowSql = (t: string, user: string) =>
  `EXISTS (SELECT 1 FROM class_subjects xt WHERE xt.class_id = ${t}.class_id
           AND xt.subject_id = ${t}.subject_id AND xt.teacher_id = ${user})`;

/** O professor leciona hoje esta disciplina nesta turma? */
export async function teachesNow(userId: string, classId: string, subjectId: string): Promise<boolean> {
  const r = await query(
    `SELECT 1 FROM class_subjects WHERE class_id = $1 AND subject_id = $2 AND teacher_id = $3 LIMIT 1`,
    [classId, subjectId, userId]
  );
  return r.rows.length > 0;
}

/** O usuário pode ver o que acontece nesta turma (canal, comunicados)? */
export async function canAccessClass(user: User, classId: string): Promise<boolean> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(classId))) return false;
  const r = await query(`SELECT school_id FROM classes WHERE id = $1`, [classId]);
  const turma = r.rows[0];
  if (!turma) return false;
  switch (user.role) {
    case 'super_admin':
      return true;
    case 'admin':
    case 'pedagogico':
      return turma.school_id === user.schoolId;
    case 'professor': {
      const t = await query(
        `SELECT 1 FROM class_teachers WHERE class_id = $1 AND teacher_id = $2
         UNION SELECT 1 FROM class_subjects WHERE class_id = $1 AND teacher_id = $2 LIMIT 1`,
        [classId, user.id]
      );
      return t.rows.length > 0;
    }
    case 'aluno':
    case 'pais':
      return (await familyClassIds(user)).includes(classId);
    default:
      return false;
  }
}
