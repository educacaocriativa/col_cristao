import { Router } from 'express';
import { query } from '../config/database';
import { authenticate, authorize, AuthRequest } from '../middleware/auth';
import { currentClassesSql, teachesRowSql } from '../utils/access';
import { inDefaultYearSql } from '../utils/schoolYear';
import { studentGradesSql, studentYears } from '../utils/studentYear';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const router = Router();
router.use(authenticate);

function todayBR(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
}

/**
 * Turma de um ano letivo que ainda não começou (ex.: turmas do ano que vem já
 * cadastradas em dezembro): não tem chamada a fazer hoje.
 */
const notFutureClass = (cls: string, today: string) =>
  `NOT EXISTS (SELECT 1 FROM classes fc JOIN academic_years fy ON fy.id = fc.academic_year_id
               WHERE fc.id = ${cls} AND fy.year > EXTRACT(YEAR FROM ${today}::date))`;

/** Disciplina de turma (alias `cs`) sem ninguém dando aula: sem professor, ou com a conta dele desativada. */
const NO_TEACHER = `(cs.teacher_id IS NULL OR EXISTS (SELECT 1 FROM users ut WHERE ut.id = cs.teacher_id AND ut.active IS NOT TRUE))`;

// ── GET /api/painel/professor — resumo da tela inicial do professor ──
router.get('/professor', authorize('professor'), async (req: AuthRequest, res) => {
  try {
    const userId = req.user!.id;
    const today = todayBR();

    // Turmas e disciplinas que leciona, com a situação da chamada de hoje.
    const turmas = await query(
      `SELECT c.id AS class_id, c.full_name,
              (SELECT COUNT(*)::int FROM class_students st WHERE st.class_id = c.id AND st.active = true) AS student_count,
              json_agg(json_build_object(
                'subject_id', s.id, 'name', s.name, 'color', s.color, 'icon', s.icon,
                'chamada_hoje', EXISTS (SELECT 1 FROM attendance a
                                        WHERE a.class_id = c.id AND a.subject_id = s.id AND a.date = $2)
              ) ORDER BY s.name) AS subjects
       FROM class_subjects cs
       JOIN classes c ON c.id = cs.class_id
       JOIN subjects s ON s.id = cs.subject_id
       WHERE cs.teacher_id = $1 AND COALESCE(c.active, true) = true AND ${notFutureClass('c.id', '$2')}
       GROUP BY c.id, c.full_name
       ORDER BY c.full_name`,
      [userId, today]
    );

    const diario = await query(
      `SELECT pd.id, to_char(pd.date, 'YYYY-MM-DD') AS date, pd.content, pd.class_id,
              c.full_name AS class_name, s.name AS subject_name, s.color AS subject_color
       FROM pedagogical_diary pd
       JOIN classes c ON c.id = pd.class_id
       JOIN subjects s ON s.id = pd.subject_id
       WHERE pd.teacher_id = $1 AND ${teachesRowSql('pd', '$1')}
       ORDER BY pd.date DESC, pd.created_at DESC
       LIMIT 5`,
      [userId]
    );

    // Expedições do professor com entregas (mais recentes primeiro).
    const expedicoes = await query(
      `SELECT a.id, a.title, a.published, c.full_name AS class_name, s.name AS subject_name, s.color AS subject_color,
              (SELECT COUNT(*)::int FROM class_students st WHERE st.class_id = a.class_id AND st.active = true) AS student_count,
              COUNT(ar.id) FILTER (WHERE ar.status IN ('completed', 'late'))::int AS delivered,
              MAX(ar.finished_at) AS last_delivery
       FROM activities a
       LEFT JOIN classes c ON c.id = a.class_id
       JOIN subjects s ON s.id = a.subject_id
       LEFT JOIN activity_results ar ON ar.activity_id = a.id
       WHERE (a.class_id IS NULL AND a.creator_id = $1) OR (c.active = true AND ${teachesRowSql('a', '$1')})
       GROUP BY a.id, c.full_name, s.name, s.color
       ORDER BY MAX(ar.finished_at) DESC NULLS LAST, a.created_at DESC
       LIMIT 5`,
      [userId]
    );

    res.json({ today, turmas: turmas.rows, diario: diario.rows, expedicoes: expedicoes.rows });
  } catch (err) {
    console.error('GET /painel/professor:', err);
    res.status(500).json({ message: 'Erro ao carregar o painel.' });
  }
});

// ── GET /api/painel/admin — resumo da tela inicial do admin da unidade ──
router.get('/admin', authorize('admin', 'pedagogico', 'super_admin'), async (req: AuthRequest, res) => {
  try {
    // Admin geral escolhe a unidade (?school_id=); os demais usam a própria
    let schoolId = req.user!.schoolId ?? null;
    if (req.user!.role === 'super_admin') {
      const q = req.query.school_id;
      schoolId = typeof q === 'string' && UUID_RE.test(q) ? q : null;
      if (!schoolId) { res.status(400).json({ message: 'Escolha uma unidade.' }); return; }
    }
    if (!schoolId) { res.status(400).json({ message: 'Usuário sem unidade vinculada.' }); return; }
    const today = todayBR();
    const ACTIVE_CLASSES = `SELECT id FROM classes WHERE school_id = $1 AND active = true`;

    const [school, counts, chamada, pendencias, loja, eventos, comunicados, desempenho] = await Promise.all([
      query(`SELECT name FROM schools WHERE id = $1`, [schoolId]),

      query(
        `SELECT
           (SELECT COUNT(*)::int FROM classes WHERE school_id = $1 AND active = true) AS turmas,
           (SELECT COUNT(DISTINCT cs.student_id)::int FROM class_students cs
              JOIN users u ON u.id = cs.student_id AND u.deleted_at IS NULL AND u.active = true
             WHERE cs.active = true AND cs.class_id IN (${ACTIVE_CLASSES})) AS alunos,
           (SELECT COUNT(*)::int FROM users WHERE school_id = $1 AND role = 'professor'
              AND deleted_at IS NULL AND active = true) AS professores,
           (SELECT COUNT(DISTINCT subject_id)::int FROM class_subjects
             WHERE class_id IN (${ACTIVE_CLASSES})) AS disciplinas`,
        [schoolId]
      ),

      // Chamadas de hoje: turma × disciplina com aula hoje no cronograma (ou, sem cronograma,
      // todas as disciplinas da turma em dia útil) e se a chamada já foi feita.
      query(
        `WITH dow AS (SELECT EXTRACT(ISODOW FROM $2::date)::int AS d),
         base AS (
           SELECT DISTINCT cs.class_id, cs.subject_id
           FROM class_subjects cs
           WHERE cs.class_id IN (${ACTIVE_CLASSES})
             AND ${notFutureClass('cs.class_id', '$2')}
             -- turma sem aluno não tem chamada a fazer
             AND EXISTS (SELECT 1 FROM class_students x WHERE x.class_id = cs.class_id AND x.active = true)
             AND (
               EXISTS (SELECT 1 FROM schedule_slots ss, dow
                       WHERE ss.class_id = cs.class_id AND ss.subject_id = cs.subject_id AND ss.day_of_week = dow.d)
               OR (NOT EXISTS (SELECT 1 FROM schedule_slots ss WHERE ss.class_id = cs.class_id)
                   AND (SELECT d FROM dow) BETWEEN 1 AND 5)
             )
         )
         SELECT COUNT(*)::int AS esperadas,
                COUNT(*) FILTER (WHERE EXISTS (SELECT 1 FROM attendance a
                  WHERE a.class_id = base.class_id AND a.subject_id = base.subject_id AND a.date = $2))::int AS feitas,
                COALESCE(json_agg(json_build_object('class_name', c.full_name, 'subject_name', s.name, 'teacher_name', t.teacher_name)
                  ORDER BY c.full_name, s.name)
                  FILTER (WHERE NOT EXISTS (SELECT 1 FROM attendance a
                    WHERE a.class_id = base.class_id AND a.subject_id = base.subject_id AND a.date = $2)), '[]') AS faltando
         FROM base
         JOIN classes c ON c.id = base.class_id
         JOIN subjects s ON s.id = base.subject_id
         LEFT JOIN LATERAL (SELECT MIN(u.name || CASE WHEN u.active THEN '' ELSE ' (desativado)' END) AS teacher_name FROM class_subjects cs2 JOIN users u ON u.id = cs2.teacher_id
                            WHERE cs2.class_id = base.class_id AND cs2.subject_id = base.subject_id) t ON true`,
        [schoolId, today]
      ),

      // Pendências de cadastro
      query(
        `SELECT
           (SELECT COUNT(*)::int FROM users u WHERE u.school_id = $1 AND u.role = 'aluno'
              AND u.deleted_at IS NULL AND u.active = true
              AND NOT EXISTS (SELECT 1 FROM class_students cs JOIN classes c ON c.id = cs.class_id
                              WHERE cs.student_id = u.id AND cs.active = true AND c.active = true)) AS alunos_sem_turma,
           (SELECT COUNT(*)::int FROM class_subjects cs
             WHERE cs.class_id IN (${ACTIVE_CLASSES}) AND ${NO_TEACHER}) AS disciplinas_sem_professor,
           (SELECT COUNT(*)::int FROM classes c WHERE c.school_id = $1 AND c.active = true
              AND NOT EXISTS (SELECT 1 FROM class_subjects cs WHERE cs.class_id = c.id)) AS turmas_sem_disciplina,
           (SELECT COUNT(*)::int FROM users u WHERE u.school_id = $1 AND u.role = 'professor'
              AND u.deleted_at IS NULL AND u.active = true
              AND NOT EXISTS (SELECT 1 FROM class_subjects cs WHERE cs.teacher_id = u.id)
              AND NOT EXISTS (SELECT 1 FROM class_teachers ct WHERE ct.teacher_id = u.id)) AS professores_sem_turma,
           (SELECT COUNT(*)::int FROM classes c WHERE c.school_id = $1 AND c.active = true
              AND NOT EXISTS (SELECT 1 FROM schedule_slots ss WHERE ss.class_id = c.id)) AS turmas_sem_cronograma`,
        [schoolId]
      ),

      query(
        `SELECT COUNT(*)::int AS pedidos_pendentes
         FROM store_purchases sp JOIN store_products p ON p.id = sp.product_id
         WHERE p.school_id = $1 AND sp.status = 'pending'`,
        [schoolId]
      ),

      query(
        `SELECT ce.id, ce.title, ce.event_type, c.full_name AS class_name,
                to_char(ce.start_datetime AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM-DD') AS date,
                to_char(COALESCE(ce.end_datetime, ce.start_datetime) AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM-DD') AS end_date
         FROM calendar_events ce LEFT JOIN classes c ON c.id = ce.class_id
         WHERE ce.school_id = $1
           AND (COALESCE(ce.end_datetime, ce.start_datetime) AT TIME ZONE 'America/Sao_Paulo')::date >= $2::date
         ORDER BY ce.start_datetime
         LIMIT 5`,
        [schoolId, today]
      ),

      query(
        `SELECT a.id, a.title, a.priority, a.published_at, c.full_name AS class_name
         FROM announcements a LEFT JOIN classes c ON c.id = a.class_id
         WHERE a.school_id = $1 AND a.published = true
           AND (a.expires_at IS NULL OR a.expires_at > NOW())
         ORDER BY a.published_at DESC
         LIMIT 3`,
        [schoolId]
      ),

      // Média da unidade e alunos abaixo de 70 / frequência abaixo de 75%
      query(
        `WITH per AS (
           SELECT g.student_id, AVG(COALESCE(g.final_score, g.score)) AS m
           FROM grades g JOIN classes c ON c.id = g.class_id
           JOIN users su ON su.id = g.student_id AND su.deleted_at IS NULL
           WHERE c.school_id = $1 AND c.active = true AND ${inDefaultYearSql('c')} AND COALESCE(g.final_score, g.score) IS NOT NULL
           GROUP BY g.student_id
         ),
         freq AS (
           SELECT ar.student_id,
                  COUNT(*) FILTER (WHERE ar.status IN ('presente','justificada'))::numeric / NULLIF(COUNT(*), 0) * 100 AS p
           FROM attendance_records ar JOIN attendance a ON a.id = ar.attendance_id
           JOIN users su ON su.id = ar.student_id AND su.deleted_at IS NULL
           JOIN classes c ON c.id = a.class_id
           WHERE c.school_id = $1 AND c.active = true AND ${inDefaultYearSql('c')}
           GROUP BY ar.student_id
         )
         SELECT (SELECT ROUND(AVG(m)::numeric, 1)::float FROM per) AS media,
                (SELECT COUNT(*)::int FROM per WHERE m < 70) AS abaixo_media,
                (SELECT COUNT(*)::int FROM freq WHERE p < 75) AS frequencia_baixa`,
        [schoolId]
      ),
    ]);

    res.json({
      today,
      school_name: school.rows[0]?.name ?? null,
      counts: counts.rows[0],
      chamada: chamada.rows[0],
      pendencias: pendencias.rows[0],
      loja: loja.rows[0],
      eventos: eventos.rows,
      comunicados: comunicados.rows,
      desempenho: desempenho.rows[0],
    });
  } catch (err) {
    console.error('GET /painel/admin:', err);
    res.status(500).json({ message: 'Erro ao carregar o painel.' });
  }
});

// ── GET /api/painel/rede — visão consolidada de todas as unidades (Admin geral) ──
router.get('/rede', authorize('super_admin'), async (_req: AuthRequest, res) => {
  try {
    const today = todayBR();
    const [schools, conteudo] = await Promise.all([
      query(
        `SELECT s.id, s.name, s.city, s.state, s.active,
                k.turmas, k.alunos, k.professores, k.coordenadores, k.admins,
                d.media, d.abaixo_media, f.frequencia, f.frequencia_baixa,
                p.alunos_sem_turma, p.turmas_sem_cronograma, p.disciplinas_sem_professor,
                ch.chamadas_hoje, ch.chamadas_feitas,
                l.ultimo_acesso
         FROM schools s
         LEFT JOIN LATERAL (
           SELECT (SELECT COUNT(*)::int FROM classes c WHERE c.school_id = s.id AND c.active = true) AS turmas,
                  (SELECT COUNT(DISTINCT cs.student_id)::int FROM class_students cs
                     JOIN classes c ON c.id = cs.class_id AND c.school_id = s.id AND c.active = true
                     JOIN users u ON u.id = cs.student_id AND u.deleted_at IS NULL AND u.active = true
                    WHERE cs.active = true) AS alunos,
                  (SELECT COUNT(*)::int FROM users u WHERE u.school_id = s.id AND u.role = 'professor' AND u.deleted_at IS NULL AND u.active = true) AS professores,
                  (SELECT COUNT(*)::int FROM users u WHERE u.school_id = s.id AND u.role = 'pedagogico' AND u.deleted_at IS NULL AND u.active = true) AS coordenadores,
                  (SELECT COUNT(*)::int FROM users u WHERE u.school_id = s.id AND u.role = 'admin' AND u.deleted_at IS NULL AND u.active = true) AS admins
         ) k ON true
         LEFT JOIN LATERAL (
           SELECT ROUND(AVG(m)::numeric, 1)::float AS media, COUNT(*) FILTER (WHERE m < 70)::int AS abaixo_media
           FROM (SELECT g.student_id, AVG(COALESCE(g.final_score, g.score)) AS m
                 FROM grades g JOIN classes c ON c.id = g.class_id
           JOIN users su ON su.id = g.student_id AND su.deleted_at IS NULL
                 WHERE c.school_id = s.id AND c.active = true AND ${inDefaultYearSql('c')} AND COALESCE(g.final_score, g.score) IS NOT NULL
                 GROUP BY g.student_id) x
         ) d ON true
         LEFT JOIN LATERAL (
           SELECT ROUND(SUM(pres)::numeric / NULLIF(SUM(tot), 0) * 100, 1)::float AS frequencia,
                  COUNT(*) FILTER (WHERE pres::numeric / NULLIF(tot, 0) * 100 < 75)::int AS frequencia_baixa
           FROM (SELECT ar.student_id,
                        COUNT(*) FILTER (WHERE ar.status IN ('presente','justificada')) AS pres, COUNT(*) AS tot
                 FROM attendance_records ar JOIN attendance a ON a.id = ar.attendance_id
           JOIN users su ON su.id = ar.student_id AND su.deleted_at IS NULL
                 JOIN classes c ON c.id = a.class_id
                 WHERE c.school_id = s.id AND c.active = true AND ${inDefaultYearSql('c')}
                 GROUP BY ar.student_id) y
         ) f ON true
         LEFT JOIN LATERAL (
           SELECT (SELECT COUNT(*)::int FROM users u WHERE u.school_id = s.id AND u.role = 'aluno'
                     AND u.deleted_at IS NULL AND u.active = true
                     AND NOT EXISTS (SELECT 1 FROM class_students cs JOIN classes c ON c.id = cs.class_id
                                     WHERE cs.student_id = u.id AND cs.active = true AND c.active = true)) AS alunos_sem_turma,
                  (SELECT COUNT(*)::int FROM classes c WHERE c.school_id = s.id AND c.active = true
                     AND NOT EXISTS (SELECT 1 FROM schedule_slots ss WHERE ss.class_id = c.id)) AS turmas_sem_cronograma,
                  (SELECT COUNT(*)::int FROM class_subjects cs JOIN classes c ON c.id = cs.class_id
                    WHERE c.school_id = s.id AND c.active = true AND ${NO_TEACHER}) AS disciplinas_sem_professor
         ) p ON true
         LEFT JOIN LATERAL (
           SELECT COUNT(*)::int AS chamadas_hoje,
                  COUNT(*) FILTER (WHERE EXISTS (SELECT 1 FROM attendance a
                    WHERE a.class_id = b.class_id AND a.subject_id = b.subject_id AND a.date = $1))::int AS chamadas_feitas
           FROM (SELECT DISTINCT cs.class_id, cs.subject_id FROM class_subjects cs
                 JOIN classes c ON c.id = cs.class_id AND c.school_id = s.id AND c.active = true
                 WHERE EXISTS (SELECT 1 FROM class_students x WHERE x.class_id = cs.class_id AND x.active = true)
                   AND ${notFutureClass('cs.class_id', '$1')}
                   AND (EXISTS (SELECT 1 FROM schedule_slots ss WHERE ss.class_id = cs.class_id AND ss.subject_id = cs.subject_id
                                 AND ss.day_of_week = EXTRACT(ISODOW FROM $1::date)::int)
                    OR (NOT EXISTS (SELECT 1 FROM schedule_slots ss WHERE ss.class_id = cs.class_id)
                        AND EXTRACT(ISODOW FROM $1::date)::int BETWEEN 1 AND 5))) b
         ) ch ON true
         LEFT JOIN LATERAL (
           SELECT MAX(u.last_login) AS ultimo_acesso FROM users u WHERE u.school_id = s.id AND u.deleted_at IS NULL
         ) l ON true
         WHERE s.deleted_at IS NULL
         ORDER BY s.name`,
        [today]
      ),
      query(
        `SELECT (SELECT COUNT(*)::int FROM books) AS livros,
                (SELECT COUNT(*)::int FROM exam_pdfs) AS provas,
                (SELECT COUNT(*)::int FROM bncc_skills) AS habilidades_bncc,
                (SELECT COUNT(*)::int FROM schools WHERE deleted_at IS NOT NULL) AS unidades_excluidas`
      ),
    ]);
    res.json({ today, schools: schools.rows, conteudo: conteudo.rows[0] });
  } catch (err) {
    console.error('GET /painel/rede:', err);
    res.status(500).json({ message: 'Erro ao carregar o painel da rede.' });
  }
});

// ── GET /api/painel/aluno — resumo da tela inicial do aluno ──
router.get('/aluno', authorize('aluno'), async (req: AuthRequest, res) => {
  try {
    const userId = req.user!.id;
    const schoolId = req.user!.schoolId;
    const MY_CLASSES = currentClassesSql('$1');
    // Média e frequência são de um ano letivo só: o mais recente com notas ou chamadas
    const year = (await studentYears(userId))[0] ?? null;

    const [coins, subjects, pendentes, trilhas, media, frequencia, comunicados] = await Promise.all([
      query(`SELECT balance, total_earned FROM student_coins WHERE user_id = $1`, [userId]),

      // Disciplinas das turmas do aluno, com professor e expedições pendentes
      query(
        `SELECT s.id, s.name, s.color, s.icon,
                MIN(u.name) AS teacher_name,
                (SELECT COUNT(*)::int FROM activities a
                  WHERE a.subject_id = s.id AND a.published = true
                    AND a.class_id IN (${MY_CLASSES})
                    AND (a.available_from IS NULL OR a.available_from <= NOW())
                    AND NOT EXISTS (SELECT 1 FROM activity_results r
                                    WHERE r.activity_id = a.id AND r.student_id = $1
                                      AND r.status IN ('completed','late'))) AS pending
         FROM class_subjects cs
         JOIN subjects s ON s.id = cs.subject_id AND s.active = true
         LEFT JOIN users u ON u.id = cs.teacher_id
         WHERE cs.class_id IN (${MY_CLASSES})
         GROUP BY s.id
         ORDER BY s.name`,
        [userId]
      ),

      // Expedições disponíveis e ainda não entregues (prazo mais próximo primeiro)
      query(
        `SELECT a.id, a.title, a.activity_type, a.available_until, a.max_score,
                s.name AS subject_name, s.color AS subject_color,
                r.status
         FROM activities a
         JOIN subjects s ON s.id = a.subject_id
         LEFT JOIN activity_results r ON r.activity_id = a.id AND r.student_id = $1
         WHERE a.published = true AND a.class_id IN (${MY_CLASSES})
           AND (a.available_from IS NULL OR a.available_from <= NOW())
           AND COALESCE(r.status, 'pending') NOT IN ('completed','late')
         ORDER BY a.available_until ASC NULLS LAST, a.created_at DESC`,
        [userId]
      ),

      // Trilhas publicadas para as turmas do aluno, com progresso
      query(
        `SELECT t.id, t.title, s.id AS subject_id, s.name AS subject_name, s.color AS subject_color, s.icon AS subject_icon,
                COUNT(DISTINCT ts.id)::int AS step_count,
                COUNT(DISTINCT tsc.id)::int AS completed_steps
         FROM learning_trails t
         LEFT JOIN subjects s ON s.id = t.subject_id
         LEFT JOIN trail_steps ts ON ts.trail_id = t.id
         LEFT JOIN trail_step_completions tsc ON tsc.trail_id = t.id AND tsc.student_id = $1
         WHERE t.class_id IN (${MY_CLASSES}) AND t.published = true AND t.target_role = 'aluno'
         GROUP BY t.id, s.id
         ORDER BY t.created_at DESC`,
        [userId]
      ),

      // Média geral = média das médias por disciplina (nota final do bimestre, ou a nota)
      query(
        `SELECT ROUND(AVG(m)::numeric, 1)::float AS media, COUNT(*)::int AS disciplinas
         FROM (SELECT AVG(COALESCE(final_score, score)) AS m
               FROM (${studentGradesSql('$1', '$2')}) g WHERE COALESCE(final_score, score) IS NOT NULL
               GROUP BY subject_id) x`,
        [userId, year]
      ),

      // Frequência geral (falta justificada conta como presença)
      query(
        `SELECT COUNT(*)::int AS total,
                COUNT(*) FILTER (WHERE ar.status = 'falta')::int AS faltas,
                ROUND(COUNT(*) FILTER (WHERE ar.status IN ('presente','justificada'))::numeric
                      / NULLIF(COUNT(*), 0) * 100, 1)::float AS percentual
         FROM attendance_records ar
         JOIN attendance a ON a.id = ar.attendance_id
         JOIN classes c ON c.id = a.class_id
         JOIN academic_years ay ON ay.id = c.academic_year_id
         WHERE ar.student_id = $1 AND ay.year = $2::int`,
        [userId, year]
      ),

      // Últimos comunicados vigentes (escola toda + turmas do aluno)
      query(
        `SELECT a.id, a.title, a.content, a.priority, a.published_at, c.full_name AS class_name,
                u.name AS creator_name
         FROM announcements a
         JOIN users u ON u.id = a.creator_id
         LEFT JOIN classes c ON c.id = a.class_id
         WHERE a.school_id = $2 AND a.published = true
           AND (a.expires_at IS NULL OR a.expires_at > NOW())
           AND (a.class_id IS NULL OR a.class_id IN (${MY_CLASSES}))
         ORDER BY a.published_at DESC
         LIMIT 3`,
        [userId, schoolId]
      ),
    ]);

    res.json({
      coins: {
        balance: coins.rows[0]?.balance ?? 0,
        total_earned: coins.rows[0]?.total_earned ?? 0,
      },
      subjects: subjects.rows,
      pendentes: { total: pendentes.rows.length, items: pendentes.rows.slice(0, 4) },
      trilhas: trilhas.rows,
      media: media.rows[0]?.media ?? null,
      frequencia: frequencia.rows[0]?.total ? frequencia.rows[0] : null,
      comunicados: comunicados.rows,
    });
  } catch (err) {
    console.error('GET /painel/aluno:', err);
    res.status(500).json({ message: 'Erro ao carregar o painel.' });
  }
});

export default router;
