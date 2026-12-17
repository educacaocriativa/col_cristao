import { Router, Response } from 'express';
import { query } from '../config/database';
import { authenticate, authorize, AuthRequest } from '../middleware/auth';
import { inDefaultYearSql, schoolYears } from '../utils/schoolYear';

const router = Router();
router.use(authenticate);
router.use(authorize('admin', 'pedagogico', 'super_admin'));

class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

function sendError(res: Response, err: unknown, fallback: string, tag: string) {
  if (err instanceof HttpError) { res.status(err.status).json({ message: err.message }); return; }
  console.error(tag, err);
  res.status(500).json({ message: fallback });
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Abaixo disso o aluno entra em "atenção" (mesma régua da legenda do sistema). */
const PASSING = 70;
/** Frequência mínima recomendada. */
const MIN_ATTENDANCE = 75;
/** Nota considerada: a final do bimestre (após recuperação) ou a nota lançada. */
const SCORE = 'COALESCE(g.final_score, g.score)';

/**
 * Filtros comuns: escola do usuário (super_admin pode passar ?school_id=),
 * turma opcional (?class_id=), bimestre opcional (?bimester=) e ano letivo (?year=).
 * Cada ano é um relatório: sem turma nem ano escolhidos, vale o ano letivo atual da unidade.
 */
async function scope(req: AuthRequest) {
  const user = req.user!;
  const params: unknown[] = [];
  const classWhere: string[] = [];

  let schoolId: string | null = user.schoolId ?? null;
  if (user.role === 'super_admin') {
    const q = req.query.school_id;
    schoolId = typeof q === 'string' && UUID_RE.test(q) ? q : null;
  } else if (!schoolId) {
    throw new HttpError(400, 'Usuário sem unidade vinculada.');
  }
  if (schoolId) { params.push(schoolId); classWhere.push(`c.school_id = $${params.length}`); }

  const classId = req.query.class_id;
  if (classId !== undefined && classId !== '') {
    if (typeof classId !== 'string' || !UUID_RE.test(classId)) throw new HttpError(400, 'Turma inválida.');
    params.push(classId);
    classWhere.push(`c.id = $${params.length}`);
  }

  const { years, current } = schoolId ? await schoolYears(schoolId) : { years: [], current: null };
  let year: number | null = null;
  let onlyActive = true;
  if (!classId) { // a turma já é de um ano só
    const asked = Number(req.query.year);
    year = years.includes(asked) ? asked : current ?? years[0] ?? null;
    // Ano que já passou: entram também as turmas desativadas no fim dele
    if (year !== null && (current === null || year < current)) onlyActive = false;
    if (year !== null) {
      params.push(year);
      classWhere.push(`c.academic_year_id IN (SELECT id FROM academic_years WHERE year = $${params.length})`);
    } else {
      classWhere.push(inDefaultYearSql('c'));
    }
  }

  if (onlyActive) classWhere.push('c.active = true');

  // Parâmetros sem o bimestre (para consultas de frequência, que não filtram por bimestre)
  const baseParams = [...params];

  let bimesterWhere = '';
  const bim = req.query.bimester;
  if (bim !== undefined && bim !== '') {
    const b = Number(bim);
    if (![1, 2, 3, 4].includes(b)) throw new HttpError(400, 'Bimestre inválido.');
    params.push(b);
    bimesterWhere = `AND g.bimester = $${params.length}`;
  }

  return { params, baseParams, classWhere: classWhere.join(' AND '), bimesterWhere, years, year };
}

// ── GET /api/relatorios/desempenho ───────────────────────────
// Resumo da unidade: médias por bimestre, turma e disciplina, frequência e alunos em atenção.
router.get('/desempenho', async (req: AuthRequest, res) => {
  try {
    const { params, baseParams, classWhere, bimesterWhere, years, year } = await scope(req);

    const gradesCte = `
      WITH g AS (
        SELECT g.student_id, g.class_id, g.subject_id, g.bimester, ${SCORE} AS nota
        FROM grades g
        JOIN users su ON su.id = g.student_id AND su.deleted_at IS NULL
        JOIN classes c ON c.id = g.class_id
        WHERE ${classWhere} ${bimesterWhere} AND ${SCORE} IS NOT NULL
      )`;
    const attCte = `
      WITH f AS (
        SELECT a.class_id, ar.student_id, ar.status
        FROM attendance_records ar
        JOIN users su ON su.id = ar.student_id AND su.deleted_at IS NULL
        JOIN attendance a ON a.id = ar.attendance_id
        JOIN classes c ON c.id = a.class_id
        WHERE ${classWhere}
      )`;

    const [resumo, byBimester, byClass, bySubject, atRisk, lowAttendance] = await Promise.all([
      query(
        `${gradesCte},
         per_student AS (SELECT student_id, AVG(nota) AS media FROM g GROUP BY student_id)
         SELECT ROUND(AVG(nota)::numeric, 1)::float AS media,
                (SELECT COUNT(*)::int FROM per_student) AS alunos_avaliados,
                (SELECT COUNT(*)::int FROM per_student WHERE media < ${PASSING}) AS alunos_abaixo,
                (SELECT COUNT(DISTINCT cs.student_id)::int FROM class_students cs JOIN classes c ON c.id = cs.class_id
                  WHERE ${classWhere} AND cs.active = true) AS alunos_total,
                (SELECT ROUND(COUNT(*) FILTER (WHERE ar.status IN ('presente','justificada'))::numeric
                          / NULLIF(COUNT(*), 0) * 100, 1)::float
                   FROM attendance_records ar JOIN attendance a ON a.id = ar.attendance_id
                   JOIN users su ON su.id = ar.student_id AND su.deleted_at IS NULL
                   JOIN classes c ON c.id = a.class_id WHERE ${classWhere}) AS frequencia
         FROM g`,
        params
      ),
      query(
        `${gradesCte}
         SELECT bimester, ROUND(AVG(nota)::numeric, 1)::float AS media, COUNT(DISTINCT student_id)::int AS alunos
         FROM g GROUP BY bimester ORDER BY bimester`,
        params
      ),
      // Por turma: média, alunos, quantos abaixo de 70, frequência
      query(
        `SELECT c.id AS class_id, c.full_name AS class_name,
                (SELECT COUNT(*)::int FROM class_students cs WHERE cs.class_id = c.id AND cs.active = true) AS alunos,
                gs.media, COALESCE(gs.abaixo, 0) AS abaixo,
                fs.frequencia
         FROM classes c
         LEFT JOIN LATERAL (
           SELECT ROUND(AVG(m)::numeric, 1)::float AS media, COUNT(*) FILTER (WHERE m < ${PASSING})::int AS abaixo
           FROM (SELECT g.student_id, AVG(${SCORE}) AS m FROM grades g
                 JOIN users su ON su.id = g.student_id AND su.deleted_at IS NULL
                 WHERE g.class_id = c.id ${bimesterWhere} AND ${SCORE} IS NOT NULL
                 GROUP BY g.student_id) x
         ) gs ON true
         LEFT JOIN LATERAL (
           SELECT ROUND(COUNT(*) FILTER (WHERE ar.status IN ('presente','justificada'))::numeric
                        / NULLIF(COUNT(*), 0) * 100, 1)::float AS frequencia
           FROM attendance_records ar JOIN attendance a ON a.id = ar.attendance_id
           JOIN users su ON su.id = ar.student_id AND su.deleted_at IS NULL
           WHERE a.class_id = c.id
         ) fs ON true
         WHERE ${classWhere}
         ORDER BY c.full_name`,
        params
      ),
      // Por disciplina
      query(
        `${gradesCte}
         SELECT s.id AS subject_id, s.name AS subject_name, s.color,
                ROUND(AVG(g.nota)::numeric, 1)::float AS media,
                COUNT(DISTINCT g.student_id) FILTER (WHERE g.nota < ${PASSING})::int AS abaixo
         FROM g JOIN subjects s ON s.id = g.subject_id
         GROUP BY s.id, s.name, s.color
         ORDER BY media ASC`,
        params
      ),
      // Alunos com média abaixo de 70 em alguma disciplina
      query(
        `${gradesCte},
         per AS (SELECT student_id, class_id, subject_id, AVG(nota) AS m FROM g GROUP BY student_id, class_id, subject_id)
         SELECT u.id AS student_id, u.name AS student_name, c.full_name AS class_name,
                ROUND(AVG(per.m)::numeric, 1)::float AS media,
                COUNT(*) FILTER (WHERE per.m < ${PASSING})::int AS disciplinas_abaixo,
                string_agg(s.name, ', ' ORDER BY s.name) FILTER (WHERE per.m < ${PASSING}) AS disciplinas
         FROM per
         JOIN users u ON u.id = per.student_id
         JOIN classes c ON c.id = per.class_id
         JOIN subjects s ON s.id = per.subject_id
         GROUP BY u.id, u.name, c.full_name
         HAVING COUNT(*) FILTER (WHERE per.m < ${PASSING}) > 0
         ORDER BY disciplinas_abaixo DESC, media ASC
         LIMIT 50`,
        params
      ),
      // Alunos com frequência abaixo do mínimo
      query(
        `${attCte}
         SELECT u.id AS student_id, u.name AS student_name, c.full_name AS class_name,
                COUNT(*) FILTER (WHERE f.status = 'falta')::int AS faltas,
                COUNT(*)::int AS aulas,
                ROUND(COUNT(*) FILTER (WHERE f.status IN ('presente','justificada'))::numeric
                      / NULLIF(COUNT(*), 0) * 100, 1)::float AS frequencia
         FROM f
         JOIN users u ON u.id = f.student_id
         JOIN classes c ON c.id = f.class_id
         GROUP BY u.id, u.name, c.full_name
         HAVING ROUND(COUNT(*) FILTER (WHERE f.status IN ('presente','justificada'))::numeric
                      / NULLIF(COUNT(*), 0) * 100, 1) < ${MIN_ATTENDANCE}
         ORDER BY frequencia ASC
         LIMIT 50`,
        baseParams
      ),
    ]);

    res.json({
      years, year,
      passing: PASSING,
      minAttendance: MIN_ATTENDANCE,
      resumo: resumo.rows[0],
      byBimester: byBimester.rows,
      classAverages: byClass.rows,
      subjectAverages: bySubject.rows,
      atRiskStudents: atRisk.rows,
      lowAttendance: lowAttendance.rows,
    });
  } catch (err) {
    sendError(res, err, 'Erro ao gerar relatório.', 'GET /relatorios/desempenho:');
  }
});

// ── GET /api/relatorios/bncc ─────────────────────────────────
router.get('/bncc', async (req: AuthRequest, res) => {
  try {
    // Só a escola (super_admin pode passar ?school_id=; sem ele, vê a rede toda)
    const user = req.user!;
    let schoolId: string | null = user.schoolId ?? null;
    if (user.role === 'super_admin') {
      const q = req.query.school_id;
      schoolId = typeof q === 'string' && UUID_RE.test(q) ? q : null;
    } else if (!schoolId) {
      throw new HttpError(400, 'Usuário sem unidade vinculada.');
    }
    const params = schoolId ? [schoolId] : [];
    const schoolCond = schoolId ? 'AND a.school_id = $1' : '';

    // Cobertura = quantas questões publicadas em expedições da unidade trabalham a habilidade
    const result = await query(
      `SELECT bs.id, bs.code, bs.description, bs.subject_area, bs.grade_level,
              COUNT(DISTINCT q.id) FILTER (WHERE a.id IS NOT NULL)::int AS question_count,
              COUNT(DISTINCT a.id)::int AS activity_count,
              COALESCE(string_agg(DISTINCT c.full_name, ', '), '') AS classes,
              CASE WHEN COUNT(DISTINCT q.id) FILTER (WHERE a.id IS NOT NULL) >= 3 THEN 'alta'
                   WHEN COUNT(DISTINCT q.id) FILTER (WHERE a.id IS NOT NULL) >= 1 THEN 'media'
                   ELSE 'baixa' END AS coverage
       FROM bncc_skills bs
       LEFT JOIN questions q ON q.bncc_skill_id = bs.id
       LEFT JOIN activity_questions aq ON aq.question_id = q.id
       LEFT JOIN activities a ON a.id = aq.activity_id AND a.published = true ${schoolCond}
       LEFT JOIN classes c ON c.id = a.class_id
       GROUP BY bs.id, bs.code, bs.description, bs.subject_area, bs.grade_level
       ORDER BY bs.grade_level NULLS LAST, bs.subject_area NULLS LAST, bs.code`,
      params
    );
    res.json(result.rows);
  } catch (err) {
    sendError(res, err, 'Erro ao buscar cobertura BNCC.', 'GET /relatorios/bncc:');
  }
});

// ── GET /api/relatorios/frequencia ───────────────────────────
// Frequência por turma (falta justificada conta como presença).
router.get('/frequencia', async (req: AuthRequest, res) => {
  try {
    const { baseParams, classWhere } = await scope(req);
    const result = await query(
      `SELECT c.id AS class_id, c.full_name AS class_name,
              COUNT(*) FILTER (WHERE ar.status = 'presente')::int AS presencas,
              COUNT(*) FILTER (WHERE ar.status = 'falta')::int AS faltas,
              COUNT(*) FILTER (WHERE ar.status = 'justificada')::int AS justificadas,
              COUNT(*)::int AS total,
              ROUND(COUNT(*) FILTER (WHERE ar.status IN ('presente','justificada'))::numeric
                    / NULLIF(COUNT(*), 0) * 100, 1)::float AS percentual
       FROM attendance_records ar
       JOIN users su ON su.id = ar.student_id AND su.deleted_at IS NULL
       JOIN attendance a ON a.id = ar.attendance_id
       JOIN classes c ON c.id = a.class_id
       WHERE ${classWhere}
       GROUP BY c.id, c.full_name
       ORDER BY percentual ASC`,
      baseParams
    );
    res.json(result.rows);
  } catch (err) {
    sendError(res, err, 'Erro ao buscar frequência.', 'GET /relatorios/frequencia:');
  }
});

export default router;
