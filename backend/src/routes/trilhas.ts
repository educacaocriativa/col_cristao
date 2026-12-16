import { Router, Response } from 'express';
import { PoolClient } from 'pg';
import { query, withTransaction } from '../config/database';
import { authenticate, authorize, AuthRequest } from '../middleware/auth';
import { canAccessClass, currentClassesSql, teachesNow, teachesRowSql } from '../utils/access';
import { parseVimeo } from '../utils/vimeo';

const router = Router();
router.use(authenticate);

type User = NonNullable<AuthRequest['user']>;

const STEP_TYPES = ['video', 'pdf', 'activity', 'text'];
const MAX_STEP_COINS = 1000;

class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

function sendError(res: Response, err: unknown, fallback: string, tag: string) {
  if (err instanceof HttpError) { res.status(err.status).json({ message: err.message }); return; }
  console.error(tag, err);
  res.status(500).json({ message: fallback });
}

async function awardCoins(db: PoolClient, userId: string, amount: number, reason: string, refId: string, description: string) {
  if (amount <= 0) return;
  await db.query(
    `INSERT INTO student_coins (user_id, balance, total_earned)
     VALUES ($1, $2, $2)
     ON CONFLICT (user_id)
     DO UPDATE SET balance = student_coins.balance + $2,
                   total_earned = student_coins.total_earned + $2,
                   updated_at = NOW()`,
    [userId, amount]
  );
  await db.query(
    `INSERT INTO coin_transactions (user_id, amount, reason, reference_id, description)
     VALUES ($1, $2, $3, $4, $5)`,
    [userId, amount, reason, refId, description]
  );
}

// ── Regras de acesso ─────────────────────────────────────────
interface TrailRow {
  id: string; school_id: string | null; class_id: string | null; subject_id: string;
  creator_id: string; published: boolean; target_role: 'aluno' | 'professor';
}

async function loadTrail(id: string): Promise<TrailRow> {
  const r = await query(
    `SELECT id, school_id, class_id, subject_id, creator_id, published, target_role
     FROM learning_trails WHERE id = $1`,
    [id]
  );
  if (!r.rows.length) throw new HttpError(404, 'Trilha não encontrada.');
  return r.rows[0];
}

/** Pode editar, publicar e excluir: quem leciona a disciplina na turma, o admin da unidade ou o super admin. */
async function canManage(user: User, t: TrailRow): Promise<boolean> {
  if (user.role === 'super_admin') return true;
  if (user.role === 'admin') return t.school_id === user.schoolId;
  if (user.role === 'professor' && t.class_id) return teachesNow(user.id, t.class_id, t.subject_id);
  return t.creator_id === user.id;
}

/** Pode ver a trilha (e, se for o público-alvo, concluir etapas). */
async function canView(user: User, t: TrailRow): Promise<boolean> {
  if (await canManage(user, t)) return true;
  if (user.role === 'professor' && t.creator_id === user.id) return true; // deixou a disciplina: só consulta
  if (user.role === 'pedagogico') return t.school_id === user.schoolId;
  if (!t.published) return false;
  if (user.role === 'aluno') {
    return t.target_role === 'aluno' && !!t.class_id && (await canAccessClass(user, t.class_id));
  }
  if (user.role === 'professor') {
    return t.target_role === 'professor' && t.school_id === user.schoolId;
  }
  return false;
}

async function loadManaged(user: User, id: string): Promise<TrailRow> {
  const t = await loadTrail(id);
  if (!(await canManage(user, t))) {
    // Não revela trilhas de outros: quem nem pode ver recebe 404.
    if (!(await canView(user, t))) throw new HttpError(404, 'Trilha não encontrada.');
    throw new HttpError(403, 'Só quem leciona a disciplina pode alterar a trilha.');
  }
  return t;
}

function parseTitle(v: unknown, label = 'o título'): string {
  const t = typeof v === 'string' ? v.trim() : '';
  if (!t) throw new HttpError(400, `Informe ${label}.`);
  if (t.length > 255) throw new HttpError(400, 'Título muito longo (máx. 255 caracteres).');
  return t;
}

function parseOptText(v: unknown, max: number, label: string): string | null {
  if (v === undefined || v === null) return null;
  if (typeof v !== 'string') throw new HttpError(400, `${label} inválido.`);
  const t = v.trim();
  if (t.length > max) throw new HttpError(400, `${label} muito longo (máx. ${max} caracteres).`);
  return t || null;
}

function parseBimester(v: unknown): number | null {
  if (v === undefined || v === null || v === '') return null;
  const b = Number(v);
  if (![1, 2, 3, 4].includes(b)) throw new HttpError(400, 'Bimestre inválido.');
  return b;
}

// ── GET /api/trilhas/opcoes — turma+disciplina em que o usuário pode criar trilha ──
router.get('/opcoes', authorize('professor', 'admin', 'super_admin'), async (req: AuthRequest, res) => {
  try {
    const user = req.user!;
    const params: unknown[] = [];
    let filter = '';
    if (user.role === 'professor') { params.push(user.id); filter = `AND cs.teacher_id = $1`; }
    else if (user.role === 'admin' || user.schoolId) { params.push(user.schoolId); filter = `AND c.school_id = $1`; }
    const r = await query(
      `SELECT c.id AS class_id, c.full_name AS class_name, s.id AS subject_id, s.name AS subject_name
       FROM class_subjects cs
       JOIN classes c ON c.id = cs.class_id
       JOIN subjects s ON s.id = cs.subject_id
       WHERE COALESCE(c.active, true) = true ${filter}
       ORDER BY c.full_name, s.name`,
      params
    );
    res.json(r.rows);
  } catch (err) {
    sendError(res, err, 'Erro ao listar opções.', 'GET /trilhas/opcoes:');
  }
});

// ── GET /api/trilhas ─────────────────────────────────────────
// ?mode=formacao → trilhas de formação de professores
// sem param     → trilhas de alunos
router.get('/', async (req: AuthRequest, res) => {
  try {
    const { role, id: userId, schoolId } = req.user!;
    const mode = req.query.mode as string;
    let sql: string;
    let params: unknown[];

    if (mode === 'formacao') {
      if (role === 'professor') {
        sql = `
          SELECT t.id, t.title, t.description, t.published,
                 COUNT(DISTINCT ts.id) AS step_count,
                 COUNT(DISTINCT tsc.id) AS completed_steps,
                 t.created_at
          FROM learning_trails t
          LEFT JOIN trail_steps ts ON ts.trail_id = t.id
          LEFT JOIN trail_step_completions tsc ON tsc.trail_id = t.id AND tsc.student_id = $2
          WHERE t.school_id = $1 AND t.target_role = 'professor' AND t.published = true
          GROUP BY t.id
          ORDER BY t.created_at DESC`;
        params = [schoolId, userId];
      } else if (role === 'admin' || role === 'super_admin' || role === 'pedagogico') {
        const all = role === 'super_admin' && !schoolId;
        sql = `
          SELECT t.id, t.title, t.description, t.published,
                 COUNT(ts.id) AS step_count, t.created_at,
                 u.name AS creator_name, s.name AS school_name
          FROM learning_trails t
          LEFT JOIN trail_steps ts ON ts.trail_id = t.id
          JOIN users u ON u.id = t.creator_id
          LEFT JOIN schools s ON s.id = t.school_id
          WHERE t.target_role = 'professor' ${all ? '' : 'AND t.school_id = $1'}
          GROUP BY t.id, u.name, s.name
          ORDER BY t.created_at DESC`;
        params = all ? [] : [schoolId];
      } else {
        res.json([]);
        return;
      }
    } else if (role === 'aluno') {
      sql = `
        SELECT t.id, t.title, t.description, t.bimester, t.published,
               sub.id AS subject_id, sub.name AS subject_name, sub.color AS subject_color, sub.icon AS subject_icon,
               c.full_name AS class_name,
               COUNT(DISTINCT ts.id) AS step_count,
               COUNT(DISTINCT tsc.id) AS completed_steps,
               t.created_at
        FROM learning_trails t
        LEFT JOIN subjects sub ON sub.id = t.subject_id
        LEFT JOIN classes c ON c.id = t.class_id
        LEFT JOIN trail_steps ts ON ts.trail_id = t.id
        LEFT JOIN trail_step_completions tsc ON tsc.trail_id = t.id AND tsc.student_id = $1
        WHERE t.class_id IN (${currentClassesSql('$1')}) AND t.published = true AND t.target_role = 'aluno'
        GROUP BY t.id, sub.id, sub.name, sub.color, sub.icon, c.full_name
        ORDER BY t.created_at DESC`;
      params = [userId];
    } else if (role === 'professor' || role === 'admin' || role === 'pedagogico' || role === 'super_admin') {
      // Professor: as que criou e as das disciplinas que leciona (menos as de turmas desativadas). Admin/coordenação: as da unidade. Super: todas.
      const where = role === 'professor' ? `(t.creator_id = $1 OR ${teachesRowSql('t', '$1')}) AND (t.class_id IS NULL OR c.active = true)`
        : role === 'super_admin' && !schoolId ? 'TRUE' : 't.school_id = $1';
      const canEdit = role === 'professor' ? `(t.class_id IS NULL OR ${teachesRowSql('t', '$1')})` : String(role !== 'pedagogico');
      sql = `
        SELECT t.id, t.title, t.description, t.bimester, t.published, t.creator_id,
               ${canEdit} AS can_edit,
               sub.id AS subject_id, sub.name AS subject_name, sub.color AS subject_color, sub.icon AS subject_icon,
               c.full_name AS class_name, u.name AS creator_name,
               COUNT(ts.id) AS step_count,
               t.created_at
        FROM learning_trails t
        LEFT JOIN subjects sub ON sub.id = t.subject_id
        LEFT JOIN classes c ON c.id = t.class_id
        LEFT JOIN trail_steps ts ON ts.trail_id = t.id
        JOIN users u ON u.id = t.creator_id
        WHERE ${where} AND t.target_role = 'aluno'
        GROUP BY t.id, sub.id, sub.name, sub.color, sub.icon, c.full_name, u.name
        ORDER BY t.created_at DESC`;
      params = where === 'TRUE' ? [] : [role === 'professor' ? userId : schoolId];
    } else {
      res.json([]);
      return;
    }

    const result = await query(sql, params);
    res.json(result.rows);
  } catch (err) {
    sendError(res, err, 'Erro ao listar trilhas.', 'GET /trilhas:');
  }
});

// ── GET /api/trilhas/:id ─────────────────────────────────────
router.get('/:id', async (req: AuthRequest, res) => {
  try {
    const user = req.user!;
    const t = await loadTrail(String(req.params.id));
    if (!(await canView(user, t))) throw new HttpError(404, 'Trilha não encontrada.');

    const trail = await query(
      `SELECT t.id, t.title, t.description, t.bimester, t.published, t.target_role,
              t.creator_id, u.name AS creator_name,
              sub.id AS subject_id, sub.name AS subject_name, sub.color AS subject_color, sub.icon AS subject_icon,
              c.id AS class_id, c.full_name AS class_name
       FROM learning_trails t
       LEFT JOIN subjects sub ON sub.id = t.subject_id
       LEFT JOIN classes c ON c.id = t.class_id
       JOIN users u ON u.id = t.creator_id
       WHERE t.id = $1`,
      [t.id]
    );

    const steps = await query(
      `SELECT ts.id, ts.step_order, ts.step_type, ts.title, ts.description,
              ts.vimeo_id, ts.vimeo_hash, ts.file_url, ts.content, ts.activity_id, ts.coins_reward, ts.required,
              a.title AS activity_title,
              (tsc.id IS NOT NULL) AS completed,
              tsc.completed_at,
              EXISTS (SELECT 1 FROM activity_results ar
                      WHERE ar.activity_id = ts.activity_id AND ar.student_id = $2
                        AND ar.status IN ('completed', 'late')) AS activity_done
       FROM trail_steps ts
       LEFT JOIN activities a ON a.id = ts.activity_id
       LEFT JOIN trail_step_completions tsc ON tsc.step_id = ts.id AND tsc.student_id = $2
       WHERE ts.trail_id = $1
       ORDER BY ts.step_order`,
      [t.id, user.id]
    );

    res.json({ ...trail.rows[0], can_manage: await canManage(user, t), steps: steps.rows });
  } catch (err) {
    sendError(res, err, 'Erro ao buscar trilha.', 'GET /trilhas/:id:');
  }
});

// ── POST /api/trilhas ────────────────────────────────────────
router.post('/', authorize('professor', 'admin', 'super_admin'), async (req: AuthRequest, res) => {
  try {
    const user = req.user!;
    const body = req.body ?? {};
    const targetRole = body.target_role === 'professor' ? 'professor' : 'aluno';
    if (targetRole === 'professor' && user.role === 'professor') {
      throw new HttpError(403, 'Apenas administradores podem criar trilhas de formação.');
    }
    const title = parseTitle(body.title);
    const description = parseOptText(body.description, 5000, 'Descrição');
    const bimester = parseBimester(body.bimester);
    const subjectId = typeof body.subject_id === 'string' ? body.subject_id : '';
    if (!subjectId) throw new HttpError(400, 'Escolha a disciplina.');

    let schoolId: string | null;
    let classId: string | null = null;

    if (targetRole === 'aluno') {
      classId = typeof body.class_id === 'string' ? body.class_id : '';
      if (!classId) throw new HttpError(400, 'Escolha a turma.');
      if (!(await canAccessClass(user, classId))) throw new HttpError(404, 'Turma não encontrada.');
      const link = await query(
        `SELECT cs.teacher_id, c.school_id FROM class_subjects cs JOIN classes c ON c.id = cs.class_id
         WHERE cs.class_id = $1 AND cs.subject_id = $2`,
        [classId, subjectId]
      );
      if (!link.rows.length) throw new HttpError(400, 'Esta disciplina não faz parte da turma escolhida.');
      if (user.role === 'professor' && !link.rows.some((r) => r.teacher_id === user.id)) {
        throw new HttpError(403, 'Você só pode criar trilhas nas disciplinas que leciona nesta turma.');
      }
      schoolId = link.rows[0].school_id;
    } else {
      const s = await query(`SELECT school_id FROM subjects WHERE id = $1`, [subjectId]);
      if (!s.rows.length || (user.role !== 'super_admin' && s.rows[0].school_id !== user.schoolId)) {
        throw new HttpError(404, 'Disciplina não encontrada.');
      }
      schoolId = s.rows[0].school_id;
    }

    const result = await query(
      `INSERT INTO learning_trails (school_id, class_id, subject_id, creator_id, title, description, bimester, target_role)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
      [schoolId, classId, subjectId, user.id, title, description, bimester, targetRole]
    );
    res.status(201).json({ id: result.rows[0].id });
  } catch (err) {
    sendError(res, err, 'Erro ao criar trilha.', 'POST /trilhas:');
  }
});

// ── PUT /api/trilhas/:id — atualiza só os campos enviados ────
router.put('/:id', authorize('professor', 'admin', 'super_admin'), async (req: AuthRequest, res) => {
  try {
    const user = req.user!;
    const t = await loadManaged(user, String(req.params.id));
    const body = req.body ?? {};
    const sets: string[] = [];
    const params: unknown[] = [];
    const set = (col: string, val: unknown) => { params.push(val); sets.push(`${col} = $${params.length}`); };

    if ('title' in body) set('title', parseTitle(body.title));
    if ('description' in body) set('description', parseOptText(body.description, 5000, 'Descrição'));
    if ('bimester' in body) set('bimester', parseBimester(body.bimester));
    if ('published' in body) {
      const published = body.published === true;
      if (published) {
        const c = await query(`SELECT COUNT(*)::int AS n FROM trail_steps WHERE trail_id = $1`, [t.id]);
        if (c.rows[0].n === 0) throw new HttpError(400, 'Adicione pelo menos uma etapa antes de publicar a trilha.');
      }
      set('published', published);
    }
    if (!sets.length) throw new HttpError(400, 'Nada para atualizar.');

    params.push(t.id);
    await query(`UPDATE learning_trails SET ${sets.join(', ')}, updated_at = NOW() WHERE id = $${params.length}`, params);
    res.json({ message: 'Trilha atualizada.' });
  } catch (err) {
    sendError(res, err, 'Erro ao atualizar trilha.', 'PUT /trilhas/:id:');
  }
});

// ── DELETE /api/trilhas/:id ──────────────────────────────────
router.delete('/:id', authorize('professor', 'admin', 'super_admin'), async (req: AuthRequest, res) => {
  try {
    const t = await loadManaged(req.user!, String(req.params.id));
    await query(`DELETE FROM learning_trails WHERE id = $1`, [t.id]);
    res.json({ message: 'Trilha removida.' });
  } catch (err) {
    sendError(res, err, 'Erro ao remover trilha.', 'DELETE /trilhas/:id:');
  }
});

// ── Etapas ───────────────────────────────────────────────────
interface StepData {
  title: string; description: string | null;
  vimeo_id: string | null; vimeo_hash: string | null; file_url: string | null;
  content: string | null; activity_id: string | null;
  coins_reward: number; required: boolean;
}

async function parseStep(trail: TrailRow, stepType: string, body: Record<string, unknown>): Promise<StepData> {
  if (!STEP_TYPES.includes(stepType)) throw new HttpError(400, 'Tipo de etapa inválido.');
  const data: StepData = {
    title: parseTitle(body.title, 'o título da etapa'),
    description: parseOptText(body.description, 2000, 'Descrição'),
    vimeo_id: null, vimeo_hash: null, file_url: null, content: null, activity_id: null,
    coins_reward: 10,
    required: body.required !== false,
  };

  if (body.coins_reward !== undefined && body.coins_reward !== null && body.coins_reward !== '') {
    const c = Number(body.coins_reward);
    if (!Number.isInteger(c) || c < 0 || c > MAX_STEP_COINS) {
      throw new HttpError(400, `Os Estelares da etapa devem ser um número inteiro entre 0 e ${MAX_STEP_COINS}.`);
    }
    data.coins_reward = c;
  }

  if (stepType === 'video') {
    const ref = parseVimeo(body.vimeo_id);
    if (!ref) throw new HttpError(400, 'Informe o ID do Vimeo (só números) ou o link do vídeo no Vimeo.');
    data.vimeo_id = ref.id;
    data.vimeo_hash = ref.hash;
  } else if (stepType === 'pdf') {
    const url = typeof body.file_url === 'string' ? body.file_url.trim() : '';
    let ok = false;
    try { ok = ['http:', 'https:'].includes(new URL(url).protocol); } catch { ok = false; }
    if (!ok) throw new HttpError(400, 'Informe um link válido para o PDF (começando com http:// ou https://).');
    data.file_url = url;
  } else if (stepType === 'text') {
    data.content = parseOptText(body.content, 20000, 'Conteúdo');
    if (!data.content) throw new HttpError(400, 'Escreva o conteúdo da etapa.');
  } else if (stepType === 'activity') {
    const activityId = typeof body.activity_id === 'string' ? body.activity_id : '';
    if (!activityId) throw new HttpError(400, 'Escolha a expedição vinculada.');
    const a = await query(`SELECT class_id, subject_id, school_id FROM activities WHERE id = $1`, [activityId]);
    const act = a.rows[0];
    if (!act) throw new HttpError(404, 'Expedição não encontrada.');
    if (trail.target_role === 'aluno' && (act.class_id !== trail.class_id || act.subject_id !== trail.subject_id)) {
      throw new HttpError(400, 'Escolha uma expedição da mesma turma e disciplina da trilha.');
    }
    if (act.school_id !== trail.school_id) throw new HttpError(404, 'Expedição não encontrada.');
    data.activity_id = activityId;
  }
  return data;
}

// ── POST /api/trilhas/:id/steps ──────────────────────────────
router.post('/:id/steps', authorize('professor', 'admin', 'super_admin'), async (req: AuthRequest, res) => {
  try {
    const t = await loadManaged(req.user!, String(req.params.id));
    const body = req.body ?? {};
    const stepType = String(body.step_type ?? '');
    const d = await parseStep(t, stepType, body);

    const created = await withTransaction(async (db) => {
      // Trava a trilha para duas etapas criadas ao mesmo tempo não pegarem a mesma posição.
      await db.query(`SELECT id FROM learning_trails WHERE id = $1 FOR UPDATE`, [t.id]);
      const maxOrder = await db.query(
        `SELECT COALESCE(MAX(step_order), 0) AS max_order FROM trail_steps WHERE trail_id = $1`,
        [t.id]
      );
      const nextOrder = Number(maxOrder.rows[0].max_order) + 1;
      const r = await db.query(
        `INSERT INTO trail_steps (trail_id, step_order, step_type, title, description, vimeo_id, vimeo_hash,
                                  file_url, content, activity_id, coins_reward, required)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id`,
        [t.id, nextOrder, stepType, d.title, d.description, d.vimeo_id, d.vimeo_hash,
         d.file_url, d.content, d.activity_id, d.coins_reward, d.required]
      );
      return { id: r.rows[0].id as string, step_order: nextOrder };
    });
    res.status(201).json(created);
  } catch (err) {
    sendError(res, err, 'Erro ao adicionar etapa.', 'POST /trilhas/:id/steps:');
  }
});

// ── PUT /api/trilhas/:id/steps/:stepId ──────────────────────
router.put('/:id/steps/:stepId', authorize('professor', 'admin', 'super_admin'), async (req: AuthRequest, res) => {
  try {
    const t = await loadManaged(req.user!, String(req.params.id));
    const s = await query(`SELECT step_type FROM trail_steps WHERE id = $1 AND trail_id = $2`, [req.params.stepId, t.id]);
    if (!s.rows.length) throw new HttpError(404, 'Etapa não encontrada.');
    const d = await parseStep(t, s.rows[0].step_type, req.body ?? {});
    await query(
      `UPDATE trail_steps SET title=$1, description=$2, vimeo_id=$3, vimeo_hash=$4, file_url=$5, content=$6,
              activity_id=$7, coins_reward=$8, required=$9
       WHERE id=$10 AND trail_id=$11`,
      [d.title, d.description, d.vimeo_id, d.vimeo_hash, d.file_url, d.content,
       d.activity_id, d.coins_reward, d.required, req.params.stepId, t.id]
    );
    res.json({ message: 'Etapa atualizada.' });
  } catch (err) {
    sendError(res, err, 'Erro ao atualizar etapa.', 'PUT /trilhas/:id/steps/:stepId:');
  }
});

// ── DELETE /api/trilhas/:id/steps/:stepId ───────────────────
router.delete('/:id/steps/:stepId', authorize('professor', 'admin', 'super_admin'), async (req: AuthRequest, res) => {
  try {
    const t = await loadManaged(req.user!, String(req.params.id));
    const r = await query(`DELETE FROM trail_steps WHERE id = $1 AND trail_id = $2 RETURNING id`, [req.params.stepId, t.id]);
    if (!r.rows.length) throw new HttpError(404, 'Etapa não encontrada.');
    res.json({ message: 'Etapa removida.' });
  } catch (err) {
    sendError(res, err, 'Erro ao remover etapa.', 'DELETE /trilhas/:id/steps/:stepId:');
  }
});

// ── POST /api/trilhas/:id/steps/:stepId/completar ───────────
// Aluno conclui etapa da trilha da sua turma OU professor conclui etapa de formação.
router.post('/:id/steps/:stepId/completar', authorize('aluno', 'professor'), async (req: AuthRequest, res) => {
  try {
    const user = req.user!;
    const t = await loadTrail(String(req.params.id));
    const isTarget = (user.role === 'aluno' && t.target_role === 'aluno')
      || (user.role === 'professor' && t.target_role === 'professor');
    if (!isTarget || !t.published || !(await canView(user, t))) throw new HttpError(404, 'Trilha não encontrada.');

    const s = await query(
      `SELECT id, step_type, activity_id, coins_reward, title FROM trail_steps WHERE id = $1 AND trail_id = $2`,
      [req.params.stepId, t.id]
    );
    const step = s.rows[0];
    if (!step) throw new HttpError(404, 'Etapa não encontrada.');

    if (step.step_type === 'activity') {
      const done = await query(
        `SELECT 1 FROM activity_results WHERE activity_id = $1 AND student_id = $2 AND status IN ('completed', 'late')`,
        [step.activity_id, user.id]
      );
      if (!done.rows.length) throw new HttpError(409, 'Entregue a expedição para concluir esta etapa.');
    }

    const out = await withTransaction(async (db) => {
      const ins = await db.query(
        `INSERT INTO trail_step_completions (trail_id, step_id, student_id) VALUES ($1,$2,$3)
         ON CONFLICT (step_id, student_id) DO NOTHING RETURNING id`,
        [t.id, step.id, user.id]
      );
      if (!ins.rows.length) return { already: true, coins: 0 };
      const coins = Number(step.coins_reward) || 0;
      await awardCoins(db, user.id, coins, 'trail_step', step.id, `Etapa concluída: ${step.title}`);
      return { already: false, coins };
    });

    if (out.already) {
      res.json({ message: 'Etapa já concluída.', alreadyCompleted: true, coinsAwarded: 0 });
      return;
    }
    res.json({ message: 'Etapa concluída!', coinsAwarded: out.coins });
  } catch (err) {
    sendError(res, err, 'Erro ao completar etapa.', 'POST /trilhas/:id/steps/:stepId/completar:');
  }
});

export default router;
