import { Router, Response } from 'express';
import { query, withTransaction } from '../config/database';
import { authenticate, authorize, AuthRequest } from '../middleware/auth';
import { canAccessClass } from '../utils/access';

const router = Router();
router.use(authenticate);

class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

function sendError(res: Response, err: unknown, fallback: string, tag: string) {
  if (err instanceof HttpError) { res.status(err.status).json({ message: err.message }); return; }
  console.error(tag, err);
  res.status(500).json({ message: fallback });
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_DAY = 6;     // segunda (1) a sábado (6)
const MAX_PERIOD = 10;

async function requireClass(req: AuthRequest, raw: unknown): Promise<string> {
  const classId = typeof raw === 'string' ? raw : '';
  if (!UUID_RE.test(classId)) throw new HttpError(400, 'Turma inválida.');
  if (!(await canAccessClass(req.user!, classId))) throw new HttpError(404, 'Turma não encontrada.');
  return classId;
}

const iso = (d: Date) => d.toISOString().slice(0, 10);

/**
 * Faixas de datas dos 4 bimestres, a partir do ano letivo da turma
 * (início e fim divididos em 4 partes iguais). Sem ano letivo, usa o ano civil atual.
 */
async function bimesterRanges(classId: string): Promise<Record<number, { start: string; end: string }>> {
  const r = await query(
    `SELECT to_char(ay.start_date, 'YYYY-MM-DD') AS start, to_char(ay.end_date, 'YYYY-MM-DD') AS end
     FROM classes c LEFT JOIN academic_years ay ON ay.id = c.academic_year_id
     WHERE c.id = $1`,
    [classId]
  );
  const year = new Date().getFullYear();
  const startStr = r.rows[0]?.start ?? `${year}-01-01`;
  const endStr = r.rows[0]?.end ?? `${year}-12-31`;
  const start = new Date(`${startStr}T12:00:00Z`);
  const end = new Date(`${endStr}T12:00:00Z`);
  const totalDays = Math.max(4, Math.round((end.getTime() - start.getTime()) / 86400000) + 1);

  const ranges: Record<number, { start: string; end: string }> = {};
  for (let b = 1; b <= 4; b++) {
    const from = new Date(start.getTime() + Math.round(((b - 1) * totalDays) / 4) * 86400000);
    const to = b === 4 ? end : new Date(start.getTime() + (Math.round((b * totalDays) / 4) - 1) * 86400000);
    ranges[b] = { start: iso(from), end: iso(to) };
  }
  return ranges;
}

// ── GET /api/schedule/week — aulas do professor na semana ────
// Precisa vir ANTES de GET / para não conflitar
router.get('/week', async (req: AuthRequest, res) => {
  try {
    const { id: userId } = req.user!;
    const result = await query(
      `SELECT ss.day_of_week, ss.period, ss.subject_id,
              sub.name AS subject_name, sub.color AS subject_color, sub.icon AS subject_icon,
              c.id AS class_id, c.full_name AS class_name
       FROM schedule_slots ss
       JOIN subjects sub ON sub.id = ss.subject_id
       JOIN classes c ON c.id = ss.class_id AND c.active = true
       LEFT JOIN academic_years ay ON ay.id = c.academic_year_id
       WHERE ss.teacher_id = $1
         -- turmas do ano que vem só entram na agenda quando o ano começar
         AND (ay.year IS NULL OR ay.year <= EXTRACT(YEAR FROM NOW() AT TIME ZONE 'America/Sao_Paulo'))
       ORDER BY ss.day_of_week, ss.period`,
      [userId]
    );
    res.json(result.rows);
  } catch (err) {
    sendError(res, err, 'Erro ao buscar agenda semanal.', 'GET /schedule/week:');
  }
});

// ── GET /api/schedule/frequencia?class_id=&bimester= ─────────
router.get('/frequencia', authorize('professor', 'admin', 'pedagogico', 'super_admin'), async (req: AuthRequest, res) => {
  try {
    const classId = await requireClass(req, req.query.class_id);
    const bimester = Number(req.query.bimester);
    if (![1, 2, 3, 4].includes(bimester)) throw new HttpError(400, 'Bimestre inválido.');

    const ranges = await bimesterRanges(classId);
    const range = ranges[bimester];
    const params = [classId, range.start, range.end];

    const [bySubject, byStudent, totals] = await Promise.all([
      // Resumo por disciplina
      query(
        `SELECT
           a.subject_id,
           sub.name AS subject_name, sub.color AS subject_color, sub.icon AS subject_icon,
           MIN(u.name) AS teacher_name,
           COUNT(DISTINCT a.id)::int AS classes_held,
           COUNT(ar.id) FILTER (WHERE ar.status = 'presente')::int    AS total_presences,
           COUNT(ar.id) FILTER (WHERE ar.status = 'falta')::int       AS total_absences,
           COUNT(ar.id) FILTER (WHERE ar.status = 'justificada')::int AS total_justified
         FROM attendance a
         JOIN subjects sub ON sub.id = a.subject_id
         LEFT JOIN users u ON u.id = a.teacher_id
         LEFT JOIN attendance_records ar ON ar.attendance_id = a.id
         WHERE a.class_id = $1 AND a.date BETWEEN $2 AND $3
         GROUP BY a.subject_id, sub.name, sub.color, sub.icon
         ORDER BY sub.name`,
        params
      ),
      // Por aluno e disciplina
      query(
        `SELECT
           ar.student_id, u.name AS student_name, a.subject_id,
           COUNT(*) FILTER (WHERE ar.status = 'presente')::int    AS presences,
           COUNT(*) FILTER (WHERE ar.status = 'falta')::int       AS absences,
           COUNT(*) FILTER (WHERE ar.status = 'justificada')::int AS justified,
           COUNT(*)::int AS total
         FROM attendance_records ar
         JOIN attendance a ON a.id = ar.attendance_id
         JOIN users u ON u.id = ar.student_id
         WHERE a.class_id = $1 AND a.date BETWEEN $2 AND $3
         GROUP BY ar.student_id, u.name, a.subject_id
         ORDER BY u.name`,
        params
      ),
      // Total por aluno (todas as disciplinas)
      query(
        `SELECT
           ar.student_id, u.name AS student_name,
           COUNT(*) FILTER (WHERE ar.status = 'presente')::int    AS presences,
           COUNT(*) FILTER (WHERE ar.status = 'falta')::int       AS absences,
           COUNT(*) FILTER (WHERE ar.status = 'justificada')::int AS justified,
           COUNT(*)::int AS total
         FROM attendance_records ar
         JOIN attendance a ON a.id = ar.attendance_id
         JOIN users u ON u.id = ar.student_id
         WHERE a.class_id = $1 AND a.date BETWEEN $2 AND $3
         GROUP BY ar.student_id, u.name
         ORDER BY u.name`,
        params
      ),
    ]);

    res.json({
      bimester,
      dateRange: range,
      ranges,
      bySubject: bySubject.rows,
      byStudent: byStudent.rows,
      totals: totals.rows,
    });
  } catch (err) {
    sendError(res, err, 'Erro ao buscar frequência.', 'GET /schedule/frequencia:');
  }
});

// ── GET /api/schedule?class_id=... ───────────────────────────
router.get('/', async (req: AuthRequest, res) => {
  try {
    const classId = await requireClass(req, req.query.class_id);
    const result = await query(
      `SELECT ss.id, ss.day_of_week, ss.period,
              ss.subject_id,
              sub.name  AS subject_name,
              sub.color AS subject_color,
              sub.icon  AS subject_icon,
              sub.code  AS subject_code,
              ss.teacher_id,
              u.name    AS teacher_name
       FROM schedule_slots ss
       JOIN subjects sub ON sub.id = ss.subject_id
       LEFT JOIN users u ON u.id = ss.teacher_id
       WHERE ss.class_id = $1
       ORDER BY ss.day_of_week, ss.period`,
      [classId]
    );
    res.json(result.rows);
  } catch (err) {
    sendError(res, err, 'Erro ao buscar cronograma.', 'GET /schedule:');
  }
});

interface Slot { subject_id: string; teacher_id: string | null; day: number; period: number }

/** Valida as aulas enviadas e define o professor de cada uma. */
async function parseSlots(classId: string, rawSlots: unknown): Promise<Slot[]> {
  if (!Array.isArray(rawSlots)) throw new HttpError(400, 'Envie a lista de aulas.');
  if (rawSlots.length > MAX_DAY * MAX_PERIOD) throw new HttpError(400, 'Aulas demais para uma semana.');

  // Disciplinas da turma e seus professores
  const cs = await query(
    `SELECT subject_id, teacher_id FROM class_subjects WHERE class_id = $1`,
    [classId]
  );
  const teachersBySubject = new Map<string, (string | null)[]>();
  for (const row of cs.rows) {
    const list = teachersBySubject.get(row.subject_id) ?? [];
    list.push(row.teacher_id);
    teachersBySubject.set(row.subject_id, list);
  }

  const seen = new Set<string>();
  const slots: Slot[] = [];
  for (const s of rawSlots as Record<string, unknown>[]) {
    const day = Number(s?.day_of_week);
    const period = Number(s?.period);
    const subjectId = String(s?.subject_id ?? '');
    if (!Number.isInteger(day) || day < 1 || day > MAX_DAY) throw new HttpError(400, 'Dia da semana inválido.');
    if (!Number.isInteger(period) || period < 1 || period > MAX_PERIOD) throw new HttpError(400, 'Horário inválido.');
    const teachers = teachersBySubject.get(subjectId);
    if (!teachers) throw new HttpError(400, 'Há aula de uma disciplina que não pertence a esta turma.');
    const key = `${day}-${period}`;
    if (seen.has(key)) throw new HttpError(400, 'Há duas aulas no mesmo horário.');
    seen.add(key);
    // Professor: o informado, se lecionar a disciplina na turma; senão, o cadastrado na turma.
    const wanted = typeof s?.teacher_id === 'string' ? s.teacher_id : null;
    const teacherId = wanted && teachers.includes(wanted) ? wanted : (teachers.find((t) => t) ?? null);
    slots.push({ subject_id: subjectId, teacher_id: teacherId, day, period });
  }
  return slots;
}

// ── POST /api/schedule/conflitos — professor com aula em outra turma no mesmo horário ──
// Não grava nada: a tela mostra o aviso e a direção decide. Só compara turmas ativas
// do mesmo ano letivo e turno (a 1ª aula da manhã não bate com a 1ª da tarde).
router.post('/conflitos', authorize('admin', 'super_admin'), async (req: AuthRequest, res) => {
  try {
    const classId = await requireClass(req, req.body?.class_id);
    const slots = (await parseSlots(classId, req.body?.slots)).filter((s) => s.teacher_id);
    const r = await query(
      `SELECT u.name AS teacher_name, o.full_name AS class_name, ss.day_of_week, ss.period
       FROM unnest($2::uuid[], $3::int[], $4::int[]) AS n(teacher_id, day, period)
       JOIN schedule_slots ss ON ss.teacher_id = n.teacher_id AND ss.day_of_week = n.day
            AND ss.period = n.period AND ss.class_id <> $1
       JOIN classes o ON o.id = ss.class_id AND o.active = true
       JOIN classes c ON c.id = $1 AND c.shift = o.shift
            AND c.academic_year_id IS NOT DISTINCT FROM o.academic_year_id
       JOIN users u ON u.id = ss.teacher_id
       ORDER BY ss.day_of_week, ss.period, u.name, o.full_name`,
      [classId, slots.map((s) => s.teacher_id), slots.map((s) => s.day), slots.map((s) => s.period)]
    );
    res.json(r.rows);
  } catch (err) {
    sendError(res, err, 'Erro ao conferir os horários.', 'POST /schedule/conflitos:');
  }
});

// ── POST /api/schedule — substitui a grade da turma ───────────
router.post('/', authorize('admin', 'super_admin'), async (req: AuthRequest, res) => {
  try {
    const classId = await requireClass(req, req.body?.class_id);
    const slots = await parseSlots(classId, req.body?.slots);

    const ay = await query(`SELECT academic_year_id FROM classes WHERE id = $1`, [classId]);
    const academicYearId = ay.rows[0]?.academic_year_id ?? null;

    await withTransaction(async (db) => {
      await db.query(`DELETE FROM schedule_slots WHERE class_id = $1`, [classId]);
      for (const s of slots) {
        await db.query(
          `INSERT INTO schedule_slots (class_id, academic_year_id, subject_id, teacher_id, day_of_week, period)
           VALUES ($1,$2,$3,$4,$5,$6)`,
          [classId, academicYearId, s.subject_id, s.teacher_id, s.day, s.period]
        );
      }
    });

    res.json({ message: 'Cronograma salvo com sucesso.', count: slots.length });
  } catch (err) {
    sendError(res, err, 'Erro ao salvar cronograma.', 'POST /schedule:');
  }
});

export default router;
