import type { PoolClient } from 'pg';
import { query } from '../config/database';

type Db = Pick<PoolClient, 'query'> | { query: typeof query };

export interface TeacherLinkResult {
  /** Disciplinas em que o professor ficou como responsável nesta turma. */
  linked: string[];
  /** Disciplinas pedidas que a turma não tem (não são acrescentadas à turma). */
  notInClass: string[];
  /** Disciplinas que já têm outro professor nesta turma. */
  taken: { subject: string; teacher: string }[];
  /** O professor ficou vinculado à turma? */
  classLinked: boolean;
}

/**
 * Vincula um professor a uma turma, nas disciplinas pedidas.
 * Regra: só vincula disciplinas que a turma JÁ tem; nunca muda a grade da turma.
 * Se nenhuma disciplina pedida puder ser vinculada, o professor não entra na turma.
 * Sem disciplinas pedidas, vincula só à turma.
 */
export async function linkTeacherToClass(
  classId: string, teacherId: string, subjectIds: string[], db: Db = { query }
): Promise<TeacherLinkResult> {
  const result: TeacherLinkResult = { linked: [], notInClass: [], taken: [], classLinked: false };
  const ids = [...new Set(subjectIds.filter(Boolean))];

  if (ids.length) {
    const rows = await db.query(
      // Professor removido do sistema não segura a disciplina
      `SELECT sub.id, sub.name, cs.id AS cs_id,
              CASE WHEN t.deleted_at IS NULL THEN cs.teacher_id END AS teacher_id, t.name AS teacher_name
       FROM subjects sub
       LEFT JOIN class_subjects cs ON cs.subject_id = sub.id AND cs.class_id = $1
       LEFT JOIN users t ON t.id = cs.teacher_id
       WHERE sub.id = ANY($2::uuid[])`,
      [classId, ids]
    );
    for (const r of rows.rows) {
      if (!r.cs_id) { result.notInClass.push(r.name); continue; }
      if (r.teacher_id && r.teacher_id !== teacherId) {
        result.taken.push({ subject: r.name, teacher: r.teacher_name ?? 'outro professor' });
        continue;
      }
      if (!r.teacher_id) {
        await db.query(`UPDATE class_subjects SET teacher_id = $1 WHERE id = $2`, [teacherId, r.cs_id]);
        // O cronograma já montado passa a aparecer na agenda dele
        await db.query(`UPDATE schedule_slots SET teacher_id = $1 WHERE class_id = $2 AND subject_id = $3`, [teacherId, classId, r.id]);
      }
      result.linked.push(r.name);
    }
  }

  if (!ids.length || result.linked.length) {
    await db.query(
      `INSERT INTO class_teachers (class_id, teacher_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
      [classId, teacherId]
    );
    result.classLinked = true;
  }
  return result;
}

/**
 * Define (ou tira, com null) o professor de uma disciplina da turma. O cronograma
 * acompanha, e quem saiu só continua na turma se ainda lecionar outra disciplina nela.
 * Devolve false se a turma não tem a disciplina. Usar dentro de uma transação.
 */
export async function setSubjectTeacher(
  db: Pick<PoolClient, 'query'>, classId: string, subjectId: string, teacherId: string | null
): Promise<boolean> {
  const rows = await db.query(
    `SELECT id, teacher_id FROM class_subjects WHERE class_id = $1 AND subject_id = $2 ORDER BY created_at, id FOR UPDATE`,
    [classId, subjectId]
  );
  if (!rows.rows.length) return false;
  const keep = rows.rows[0].id as string;
  await db.query(`DELETE FROM class_subjects WHERE class_id = $1 AND subject_id = $2 AND id <> $3`, [classId, subjectId, keep]);
  await db.query(`UPDATE class_subjects SET teacher_id = $1 WHERE id = $2`, [teacherId, keep]);
  await db.query(`UPDATE schedule_slots SET teacher_id = $1 WHERE class_id = $2 AND subject_id = $3`, [teacherId, classId, subjectId]);
  if (teacherId) {
    await db.query(`INSERT INTO class_teachers (class_id, teacher_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [classId, teacherId]);
  }
  await unlinkIdleTeachers(db, classId, rows.rows.map((r) => r.teacher_id as string | null).filter((t) => t !== teacherId));
  return true;
}

/** Tira da turma os professores informados que não lecionam mais nenhuma disciplina nela. */
export async function unlinkIdleTeachers(db: Pick<PoolClient, 'query'>, classId: string, teacherIds: (string | null)[]) {
  const ids = teacherIds.filter((t): t is string => !!t);
  if (!ids.length) return;
  await db.query(
    `DELETE FROM class_teachers ct WHERE ct.class_id = $1 AND ct.teacher_id = ANY($2::uuid[])
       AND NOT EXISTS (SELECT 1 FROM class_subjects cs WHERE cs.class_id = ct.class_id AND cs.teacher_id = ct.teacher_id)`,
    [classId, ids]
  );
}

/** Texto curto com o que não foi vinculado, para mostrar ao usuário. */
export function describeLinkIssues(className: string, r: TeacherLinkResult): string[] {
  const out: string[] = [];
  if (r.notInClass.length) out.push(`${className}: a turma não tem ${r.notInClass.join(', ')}`);
  for (const t of r.taken) out.push(`${className}: ${t.subject} já é do(a) ${t.teacher} (para trocar: Turmas → Disciplinas e professores)`);
  if (!r.classLinked) out.push(`${className}: professor não vinculado (nenhuma disciplina possível)`);
  return out;
}
