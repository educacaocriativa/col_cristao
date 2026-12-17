import { Router, Response } from 'express';
import { query } from '../config/database';
import { authenticate, authorize, AuthRequest } from '../middleware/auth';
import { canAccessClass, familyClassIds, teacherClassesSql } from '../utils/access';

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
const EVENT_TYPES = ['aula', 'feriado', 'evento', 'prova', 'atividade', 'reuniao', 'recesso', 'outro'];
const TZ = 'America/Sao_Paulo';

/** Valida "AAAA-MM-DD" (data real do calendário). */
function parseDate(raw: unknown, label: string): string {
  const s = typeof raw === 'string' ? raw.slice(0, 10) : '';
  const d = new Date(`${s}T12:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s) {
    throw new HttpError(400, `${label} inválida.`);
  }
  return s;
}

// ── GET /api/calendar?from=AAAA-MM-DD&to=AAAA-MM-DD (ou ?year=&month=) ──
// Direção e coordenação: eventos da unidade. Professor, aluno e pais: da escola toda + das próprias turmas.
router.get('/', async (req: AuthRequest, res) => {
  try {
    const user = req.user!;
    const params: unknown[] = [];
    const where: string[] = [];

    if (user.role === 'super_admin') {
      if (typeof req.query.school_id === 'string' && UUID_RE.test(req.query.school_id)) {
        params.push(req.query.school_id);
        where.push(`ce.school_id = $${params.length}`);
      }
    } else {
      params.push(user.schoolId);
      where.push(`ce.school_id = $${params.length}`);
    }

    if (user.role === 'aluno' || user.role === 'pais') {
      params.push(await familyClassIds(user));
      where.push(`(ce.class_id IS NULL OR ce.class_id = ANY($${params.length}::uuid[]))`);
    } else if (user.role === 'professor') {
      params.push(user.id);
      where.push(`(ce.class_id IS NULL OR ce.class_id IN ${teacherClassesSql(`$${params.length}`)})`);
    }

    // Período: from/to, ou ano/mês
    let from: string | null = null;
    let to: string | null = null;
    if (req.query.from) from = parseDate(req.query.from, 'Data inicial');
    if (req.query.to) to = parseDate(req.query.to, 'Data final');
    const year = Number(req.query.year);
    const month = Number(req.query.month);
    if (!from && !to && Number.isInteger(year) && year > 1900) {
      if (Number.isInteger(month) && month >= 1 && month <= 12) {
        const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
        from = `${year}-${String(month).padStart(2, '0')}-01`;
        to = `${year}-${String(month).padStart(2, '0')}-${last}`;
      } else {
        from = `${year}-01-01`;
        to = `${year}-12-31`;
      }
    }
    // Evento aparece no período se qualquer dia dele cair dentro
    if (to) {
      params.push(to);
      where.push(`(ce.start_datetime AT TIME ZONE '${TZ}')::date <= $${params.length}`);
    }
    if (from) {
      params.push(from);
      where.push(`(COALESCE(ce.end_datetime, ce.start_datetime) AT TIME ZONE '${TZ}')::date >= $${params.length}`);
    }

    params.push(user.id, user.role, user.schoolId ?? null);
    const [pUser, pRole, pSchool] = [params.length - 2, params.length - 1, params.length];

    const result = await query(
      `SELECT ce.id, ce.title, ce.description, ce.event_type, ce.all_day, ce.color, ce.class_id,
              to_char(ce.start_datetime AT TIME ZONE '${TZ}', 'YYYY-MM-DD') AS date,
              to_char(COALESCE(ce.end_datetime, ce.start_datetime) AT TIME ZONE '${TZ}', 'YYYY-MM-DD') AS end_date,
              c.full_name AS class_name, u.name AS creator_name,
              (ce.creator_id = $${pUser} OR $${pRole} = 'super_admin'
                OR ($${pRole} IN ('admin','pedagogico') AND ce.school_id = $${pSchool})) AS can_delete
       FROM calendar_events ce
       JOIN users u ON u.id = ce.creator_id
       LEFT JOIN classes c ON c.id = ce.class_id
       ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
       ORDER BY ce.start_datetime, ce.title`,
      params
    );
    res.json(result.rows);
  } catch (err) {
    sendError(res, err, 'Erro ao buscar calendário.', 'GET /calendar:');
  }
});

/** Campos do formulário (evento de dia inteiro), já conferidos. */
const CLASS_OFF = 'Esta turma está desativada. Escolha outra turma ou a escola toda.';

function eventFields(body: Record<string, unknown>) {
  const title = typeof body.title === 'string' ? body.title.trim() : '';
  if (!title) throw new HttpError(400, 'Informe o nome do evento.');
  if (title.length > 255) throw new HttpError(400, 'Nome muito longo (máx. 255 caracteres).');
  const description = typeof body.description === 'string' && body.description.trim() ? body.description.trim() : null;

  const eventType = String(body.event_type ?? 'evento');
  if (!EVENT_TYPES.includes(eventType)) throw new HttpError(400, 'Tipo de evento inválido.');

  const date = parseDate(body.date ?? body.start_datetime, 'Data');
  const endDate = body.end_date ? parseDate(body.end_date, 'Data final') : null;
  for (const d of [date, endDate]) {
    if (d && (d < '2000-01-01' || d > '2100-12-31')) throw new HttpError(400, `Confira o ano da data: ${d.slice(0, 4)}.`);
  }
  if (endDate && endDate < date) throw new HttpError(400, 'A data final não pode ser antes da data inicial.');

  const color = typeof body.color === 'string' && /^#[0-9a-f]{6}$/i.test(body.color) ? body.color : null;

  return { title, description, eventType, date, endDate, color };
}

// ── POST /api/calendar ───────────────────────────────────────
// Evento de dia inteiro: { title, date, end_date?, event_type, class_id?, description? }
router.post('/', authorize('admin', 'pedagogico', 'super_admin'), async (req: AuthRequest, res) => {
  try {
    const user = req.user!;
    const body = req.body ?? {};

    const { title, description, eventType, date, endDate, color } = eventFields(body);

    let classId: string | null = null;
    let schoolId: string | null = user.schoolId ?? null;
    if (body.class_id) {
      if (typeof body.class_id !== 'string' || !UUID_RE.test(body.class_id)) throw new HttpError(400, 'Turma inválida.');
      const c = await query(`SELECT school_id, active FROM classes WHERE id = $1`, [body.class_id]);
      if (!c.rows[0] || !(await canAccessClass(user, body.class_id))) throw new HttpError(404, 'Turma não encontrada.');
      if (!c.rows[0].active) throw new HttpError(400, CLASS_OFF);
      classId = body.class_id;
      schoolId = c.rows[0].school_id;
    } else if (user.role === 'super_admin') {
      if (typeof body.school_id !== 'string' || !UUID_RE.test(body.school_id)) {
        throw new HttpError(400, 'Escolha a unidade ou a turma do evento.');
      }
      schoolId = body.school_id;
    }
    if (!schoolId) throw new HttpError(400, 'Usuário sem unidade vinculada.');

    const result = await query(
      `INSERT INTO calendar_events
         (school_id, class_id, creator_id, title, description, event_type, start_datetime, end_datetime, all_day, color)
       VALUES ($1,$2,$3,$4,$5,$6,
               ($7::date + time '00:00') AT TIME ZONE '${TZ}',
               CASE WHEN $8::date IS NULL THEN NULL ELSE ($8::date + time '23:59:59') AT TIME ZONE '${TZ}' END,
               true, $9)
       RETURNING id`,
      [schoolId, classId, user.id, title, description, eventType, date, endDate, color]
    );

    res.status(201).json({ id: result.rows[0].id, message: 'Evento criado.' });
  } catch (err) {
    sendError(res, err, 'Erro ao criar evento.', 'POST /calendar:');
  }
});

/** Evento que este usuário pode editar e remover. */
async function loadEditable(user: NonNullable<AuthRequest['user']>, rawId: unknown) {
  const id = String(rawId);
  if (!UUID_RE.test(id)) throw new HttpError(404, 'Evento não encontrado.');
  const r = await query(`SELECT school_id, creator_id, class_id FROM calendar_events WHERE id = $1`, [id]);
  const ev = r.rows[0];
  if (!ev) throw new HttpError(404, 'Evento não encontrado.');
  const allowed = user.role === 'super_admin' || ev.creator_id === user.id
    || ((user.role === 'admin' || user.role === 'pedagogico') && ev.school_id === user.schoolId);
  if (!allowed) throw new HttpError(403, 'Você não pode alterar este evento.');
  return { id, school_id: ev.school_id as string, class_id: ev.class_id as string | null };
}

// ── PUT /api/calendar/:id ────────────────────────────────────
// Mesmos campos do POST. O evento continua na unidade dele.
router.put('/:id', authorize('admin', 'pedagogico', 'super_admin'), async (req: AuthRequest, res) => {
  try {
    const ev = await loadEditable(req.user!, req.params.id);
    const body = req.body ?? {};
    const { title, description, eventType, date, endDate } = eventFields(body);
    const classId = body.class_id ? String(body.class_id) : null;
    if (classId && classId !== ev.class_id) {
      const c = UUID_RE.test(classId) ? await query(`SELECT active FROM classes WHERE id = $1 AND school_id = $2`, [classId, ev.school_id]) : null;
      if (!c?.rows[0]) throw new HttpError(404, 'Turma não encontrada.');
      if (!c.rows[0].active) throw new HttpError(400, CLASS_OFF);
    }
    const r = await query(
      `UPDATE calendar_events SET title = $2, description = $3, event_type = $4, class_id = $5, all_day = true,
              start_datetime = ($6::date + time '00:00') AT TIME ZONE '${TZ}',
              end_datetime = CASE WHEN $7::date IS NULL THEN NULL ELSE ($7::date + time '23:59:59') AT TIME ZONE '${TZ}' END
        WHERE id = $1`,
      [ev.id, title, description, eventType, classId, date, endDate]
    );
    if (!r.rowCount) throw new HttpError(404, 'Evento não encontrado.');
    res.json({ message: 'Evento atualizado.' });
  } catch (err) {
    sendError(res, err, 'Erro ao atualizar evento.', 'PUT /calendar/:id:');
  }
});

// ── DELETE /api/calendar/:id ─────────────────────────────────
router.delete('/:id', authorize('admin', 'pedagogico', 'super_admin'), async (req: AuthRequest, res) => {
  try {
    const user = req.user!;
    const { id } = await loadEditable(user, req.params.id);
    await query(`DELETE FROM calendar_events WHERE id = $1`, [id]);
    res.json({ message: 'Evento removido.' });
  } catch (err) {
    sendError(res, err, 'Erro ao remover evento.', 'DELETE /calendar/:id:');
  }
});

export default router;
