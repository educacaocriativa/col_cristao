import { Router, Response } from 'express';
import { query } from '../config/database';
import { authenticate, authorize, AuthRequest } from '../middleware/auth';
import { canAccessClass, teachesNow, teachesRowSql } from '../utils/access';

const router = Router();
router.use(authenticate);
router.use(authorize('professor', 'admin', 'pedagogico', 'super_admin'));

const MAX_TEXT = 10000;

class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

function sendError(res: Response, err: unknown, fallback: string, tag: string) {
  if (err instanceof HttpError) { res.status(err.status).json({ message: err.message }); return; }
  console.error(tag, err);
  res.status(500).json({ message: fallback });
}

type User = NonNullable<AuthRequest['user']>;

/** Data no formato AAAA-MM-DD e que existe no calendário. */
function parseDate(v: unknown): string {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) throw new HttpError(400, 'Informe uma data válida.');
  const d = new Date(v + 'T12:00:00Z');
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== v) throw new HttpError(400, 'Informe uma data válida.');
  const year = Number(v.slice(0, 4));
  if (year < 2000 || year > 2100) throw new HttpError(400, 'Informe uma data válida.');
  return v;
}

function optText(v: unknown, label: string): string | null {
  if (v === null || v === undefined) return null;
  if (typeof v !== 'string') throw new HttpError(400, `${label} inválido.`);
  const t = v.trim();
  if (t.length > MAX_TEXT) throw new HttpError(400, `${label} muito longo (máx. ${MAX_TEXT} caracteres).`);
  return t || null;
}

function parseBody(body: Record<string, unknown>) {
  const content = optText(body.content, 'Relato');
  if (!content) throw new HttpError(400, 'Escreva o relato da aula.');
  return {
    date: parseDate(body.date),
    content,
    objectives: optText(body.objectives, 'Objetivos'),
    methodology: optText(body.methodology, 'Metodologia'),
    resources: optText(body.resources, 'Recursos'),
  };
}

/** A disciplina pertence à turma e o usuário pode escrever nela? */
async function assertCanWrite(user: User, classId: unknown, subjectId: unknown) {
  if (typeof classId !== 'string' || !classId) throw new HttpError(400, 'Turma não informada.');
  if (typeof subjectId !== 'string' || !subjectId) throw new HttpError(400, 'Escolha a disciplina.');
  if (!(await canAccessClass(user, classId))) throw new HttpError(404, 'Turma não encontrada.');
  const link = await query(
    `SELECT teacher_id FROM class_subjects WHERE class_id = $1 AND subject_id = $2`,
    [classId, subjectId]
  );
  if (!link.rows.length) throw new HttpError(400, 'Esta disciplina não faz parte da turma.');
  if (user.role === 'professor' && !link.rows.some((r) => r.teacher_id === user.id)) {
    throw new HttpError(403, 'Você só pode registrar aulas das disciplinas que leciona nesta turma.');
  }
}

/** Carrega uma entrada e confere se o usuário pode alterá-la. */
async function loadEditable(user: User, id: string) {
  const r = await query(
    `SELECT pd.id, pd.teacher_id, pd.class_id, pd.subject_id, c.school_id
     FROM pedagogical_diary pd JOIN classes c ON c.id = pd.class_id
     WHERE pd.id = $1`,
    [id]
  );
  const e = r.rows[0];
  if (!e) throw new HttpError(404, 'Registro não encontrado.');
  // Quem deixou a disciplina continua vendo o que registrou, mas não altera mais
  const isAuthor = e.teacher_id === user.id
    && (user.role !== 'professor' || await teachesNow(user.id, e.class_id, e.subject_id));
  const isManager = user.role === 'super_admin'
    || ((user.role === 'admin' || user.role === 'pedagogico') && e.school_id === user.schoolId);
  if (!isAuthor && !isManager) throw new HttpError(404, 'Registro não encontrado.');
  return e;
}

// ── GET /api/diario?class_id=&subject_id=&date_from=&date_to= ─
router.get('/', async (req: AuthRequest, res) => {
  try {
    const user = req.user!;
    const { class_id, subject_id, date_from, date_to } = req.query;
    const params: unknown[] = [];
    let filter = '';
    let canEdit = 'true';

    if (user.role === 'professor') {
      params.push(user.id); // Os próprios registros e os das disciplinas que leciona hoje (inclusive de quem dava a aula antes)
      filter += ` AND (pd.teacher_id = $${params.length} OR ${teachesRowSql('pd', `$${params.length}`)})`;
      canEdit = `(pd.teacher_id = $${params.length} AND ${teachesRowSql('pd', `$${params.length}`)})`;
    } else if (user.role !== 'super_admin') {
      params.push(user.schoolId); filter += ` AND c.school_id = $${params.length}`;
    }
    if (class_id) {
      if (!(await canAccessClass(user, String(class_id)))) throw new HttpError(404, 'Turma não encontrada.');
      params.push(class_id); filter += ` AND pd.class_id = $${params.length}`;
    }
    if (subject_id) { params.push(subject_id); filter += ` AND pd.subject_id = $${params.length}`; }
    if (date_from) { params.push(parseDate(date_from)); filter += ` AND pd.date >= $${params.length}`; }
    if (date_to) { params.push(parseDate(date_to)); filter += ` AND pd.date <= $${params.length}`; }

    const result = await query(
      `SELECT pd.id, to_char(pd.date, 'YYYY-MM-DD') AS date, pd.content, pd.objectives, pd.methodology, pd.resources,
              pd.teacher_id, pd.subject_id, pd.class_id, ${canEdit} AS can_edit,
              u.name AS teacher_name, sub.name AS subject_name, sub.color AS subject_color,
              c.full_name AS class_name
       FROM pedagogical_diary pd
       JOIN users u ON u.id = pd.teacher_id
       JOIN subjects sub ON sub.id = pd.subject_id
       JOIN classes c ON c.id = pd.class_id
       WHERE 1=1 ${filter}
       ORDER BY pd.date DESC, pd.created_at DESC`,
      params
    );
    res.json(result.rows);
  } catch (err) {
    sendError(res, err, 'Erro ao buscar diário.', 'GET /diario:');
  }
});

// ── POST /api/diario ─────────────────────────────────────────
router.post('/', async (req: AuthRequest, res) => {
  try {
    const user = req.user!;
    const { class_id, subject_id } = req.body ?? {};
    const b = parseBody(req.body ?? {});
    await assertCanWrite(user, class_id, subject_id);

    const result = await query(
      `INSERT INTO pedagogical_diary (teacher_id, class_id, subject_id, date, content, objectives, methodology, resources)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
      [user.id, class_id, subject_id, b.date, b.content, b.objectives, b.methodology, b.resources]
    );
    res.status(201).json({ id: result.rows[0].id, message: 'Registro criado.' });
  } catch (err) {
    sendError(res, err, 'Erro ao criar registro.', 'POST /diario:');
  }
});

// ── PUT /api/diario/:id ──────────────────────────────────────
router.put('/:id', async (req: AuthRequest, res) => {
  try {
    const user = req.user!;
    const entry = await loadEditable(user, String(req.params.id));
    const b = parseBody(req.body ?? {});
    const subjectId = req.body?.subject_id;
    await assertCanWrite(user, entry.class_id, subjectId);

    await query(
      `UPDATE pedagogical_diary
       SET date=$1, subject_id=$2, content=$3, objectives=$4, methodology=$5, resources=$6, updated_at=NOW()
       WHERE id=$7`,
      [b.date, subjectId, b.content, b.objectives, b.methodology, b.resources, entry.id]
    );
    res.json({ message: 'Registro atualizado.' });
  } catch (err) {
    sendError(res, err, 'Erro ao atualizar registro.', 'PUT /diario/:id:');
  }
});

// ── DELETE /api/diario/:id ───────────────────────────────────
router.delete('/:id', async (req: AuthRequest, res) => {
  try {
    const entry = await loadEditable(req.user!, String(req.params.id));
    await query(`DELETE FROM pedagogical_diary WHERE id = $1`, [entry.id]);
    res.json({ message: 'Registro removido.' });
  } catch (err) {
    sendError(res, err, 'Erro ao remover registro.', 'DELETE /diario/:id:');
  }
});

export default router;
