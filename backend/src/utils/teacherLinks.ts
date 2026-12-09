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
      `SELECT sub.id, sub.name, cs.id AS cs_id, cs.teacher_id, t.name AS teacher_name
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

/** Texto curto com o que não foi vinculado, para mostrar ao usuário. */
export function describeLinkIssues(className: string, r: TeacherLinkResult): string[] {
  const out: string[] = [];
  if (r.notInClass.length) out.push(`${className}: a turma não tem ${r.notInClass.join(', ')}`);
  for (const t of r.taken) out.push(`${className}: ${t.subject} já é do(a) ${t.teacher}`);
  if (!r.classLinked) out.push(`${className}: professor não vinculado (nenhuma disciplina possível)`);
  return out;
}
