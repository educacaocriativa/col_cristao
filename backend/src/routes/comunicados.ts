import { Router, Response } from 'express';
import { query } from '../config/database';
import { authenticate, authorize, AuthRequest } from '../middleware/auth';
import { canAccessClass, familyClassIds } from '../utils/access';

const router = Router();
router.use(authenticate);

const PRIORITIES = ['normal', 'urgente', 'informativo'] as const;
const STAFF = ['professor', 'admin', 'pedagogico', 'super_admin'];

/** Erro com status HTTP, convertido em resposta por sendError. */
class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

function sendError(res: Response, err: unknown, fallback: string, tag: string) {
  if (err instanceof HttpError) { res.status(err.status).json({ message: err.message }); return; }
  console.error(tag, err);
  res.status(500).json({ message: fallback });
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// ── GET /api/comunicados ─────────────────────────────────────
// Aluno/pais: gerais da escola + os das turmas (próprias ou dos filhos), só vigentes.
// Equipe: todos da escola; ?class_id= filtra; ?incluir_expirados=1 mostra os vencidos.
router.get('/', async (req: AuthRequest, res) => {
  try {
    const user = req.user!;
    const { role, id: userId, schoolId } = user;
    const { class_id, incluir_expirados, school_id } = req.query;

    const params: unknown[] = [userId, role];
    const where: string[] = ['a.published = true'];

    if (role === 'super_admin') {
      if (typeof school_id === 'string' && UUID_RE.test(school_id)) {
        params.push(school_id);
        where.push(`a.school_id = $${params.length}`);
      }
    } else {
      params.push(schoolId);
      where.push(`a.school_id = $${params.length}`);
    }

    const isStaff = STAFF.includes(role);
    if (!(isStaff && incluir_expirados === '1')) {
      where.push(`(a.expires_at IS NULL OR a.expires_at > NOW())`);
    }

    if (role === 'aluno' || role === 'pais') {
      params.push(await familyClassIds(user));
      where.push(`(a.class_id IS NULL OR a.class_id = ANY($${params.length}::uuid[]))`);
    } else if (typeof class_id === 'string' && UUID_RE.test(class_id)) {
      params.push(class_id);
      where.push(`(a.class_id IS NULL OR a.class_id = $${params.length})`);
    }

    const result = await query(
      `SELECT a.id, a.title, a.content, a.priority, a.published_at, a.expires_at,
              to_char(a.expires_at AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM-DD') AS expires_on,
              (a.expires_at IS NOT NULL AND a.expires_at <= NOW()) AS expired,
              a.class_id, c.full_name AS class_name,
              a.creator_id, u.name AS creator_name, u.role AS creator_role,
              (a.creator_id = $1
                OR $2 = 'super_admin'
                OR ($2 IN ('admin','pedagogico') AND a.school_id = (SELECT school_id FROM users WHERE id = $1))
              ) AS can_delete
       FROM announcements a
       JOIN users u ON u.id = a.creator_id
       LEFT JOIN classes c ON c.id = a.class_id
       WHERE ${where.join(' AND ')}
       ORDER BY CASE a.priority WHEN 'urgente' THEN 0 WHEN 'informativo' THEN 1 ELSE 2 END,
                a.published_at DESC`,
      params
    );
    res.json(result.rows);
  } catch (err) {
    sendError(res, err, 'Erro ao listar comunicados.', 'GET /comunicados:');
  }
});

// ── POST /api/comunicados ────────────────────────────────────
// class_id vazio = toda a escola (só admin/pedagógico/super). Professor precisa escolher turma.
router.post('/', authorize('professor', 'admin', 'pedagogico', 'super_admin'), async (req: AuthRequest, res) => {
  try {
    const user = req.user!;
    const body = req.body ?? {};

    const title = typeof body.title === 'string' ? body.title.trim() : '';
    const content = typeof body.content === 'string' ? body.content.trim() : '';
    if (!title) throw new HttpError(400, 'Informe o título.');
    if (title.length > 255) throw new HttpError(400, 'Título muito longo (máx. 255 caracteres).');
    if (!content) throw new HttpError(400, 'Escreva o conteúdo do comunicado.');
    if (content.length > 10000) throw new HttpError(400, 'Conteúdo muito longo (máx. 10.000 caracteres).');

    const priority = body.priority ?? 'normal';
    if (!PRIORITIES.includes(priority)) throw new HttpError(400, 'Prioridade inválida.');

    // Data de expiração (opcional): AAAA-MM-DD, vale até o fim daquele dia.
    let expiresOn: string | null = null;
    if (body.expires_at) {
      const s = String(body.expires_at).slice(0, 10);
      const d = new Date(`${s}T12:00:00Z`);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s) {
        throw new HttpError(400, 'Data de expiração inválida.');
      }
      const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
      if (s < today) throw new HttpError(400, 'A data de expiração não pode estar no passado.');
      expiresOn = s;
    }

    // Destino: turma específica ou escola toda
    let classId: string | null = null;
    let schoolId: string | null = user.schoolId ?? null;
    if (body.class_id) {
      if (typeof body.class_id !== 'string' || !UUID_RE.test(body.class_id)) {
        throw new HttpError(400, 'Turma inválida.');
      }
      const c = await query(`SELECT school_id FROM classes WHERE id = $1 AND active = true`, [body.class_id]);
      if (!c.rows[0]) throw new HttpError(404, 'Turma não encontrada.');
      if (!(await canAccessClass(user, body.class_id))) {
        throw new HttpError(403, 'Você não pode publicar para esta turma.');
      }
      classId = body.class_id;
      schoolId = c.rows[0].school_id;
    } else {
      if (user.role === 'professor') {
        throw new HttpError(400, 'Escolha a turma que vai receber o comunicado.');
      }
      if (user.role === 'super_admin') {
        if (typeof body.school_id !== 'string' || !UUID_RE.test(body.school_id)) {
          throw new HttpError(400, 'Escolha a unidade ou a turma que vai receber o comunicado.');
        }
        schoolId = body.school_id;
      }
    }
    if (!schoolId) throw new HttpError(400, 'Usuário sem unidade vinculada.');

    const result = await query(
      `INSERT INTO announcements (school_id, class_id, creator_id, title, content, priority, expires_at)
       VALUES ($1,$2,$3,$4,$5,$6,
               CASE WHEN $7::date IS NULL THEN NULL
                    ELSE ($7::date + time '23:59:59') AT TIME ZONE 'America/Sao_Paulo' END)
       RETURNING id`,
      [schoolId, classId, user.id, title, content, priority, expiresOn]
    );

    res.status(201).json({ id: result.rows[0].id, message: 'Comunicado publicado.' });
  } catch (err) {
    sendError(res, err, 'Erro ao criar comunicado.', 'POST /comunicados:');
  }
});

// ── DELETE /api/comunicados/:id ──────────────────────────────
// Autor, admin/pedagógico da mesma escola ou super admin.
router.delete('/:id', authorize('professor', 'admin', 'pedagogico', 'super_admin'), async (req: AuthRequest, res) => {
  try {
    const user = req.user!;
    const id = String(req.params.id);
    if (!UUID_RE.test(id)) throw new HttpError(404, 'Comunicado não encontrado.');

    const r = await query(`SELECT school_id, creator_id FROM announcements WHERE id = $1`, [id]);
    const ann = r.rows[0];
    if (!ann) throw new HttpError(404, 'Comunicado não encontrado.');

    const allowed =
      user.role === 'super_admin' ||
      ann.creator_id === user.id ||
      ((user.role === 'admin' || user.role === 'pedagogico') && ann.school_id === user.schoolId);
    if (!allowed) throw new HttpError(403, 'Você não pode remover este comunicado.');

    await query(`DELETE FROM announcements WHERE id = $1`, [id]);
    res.json({ message: 'Comunicado removido.' });
  } catch (err) {
    sendError(res, err, 'Erro ao remover comunicado.', 'DELETE /comunicados/:id:');
  }
});

export default router;
