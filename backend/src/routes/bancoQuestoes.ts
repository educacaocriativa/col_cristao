import { Router, Response } from 'express';
import { z } from 'zod';
import { query } from '../config/database';
import { authenticate, authorize, AuthRequest } from '../middleware/auth';
import { QUESTION_KINDS, cleanQuestion, questionProblem, questionSchema, type ExamQuestion } from '../utils/examQuestions';

// Banco de questões da unidade (construtor de provas, fase 2).
//   - ver e usar: professor, coordenação e direção da unidade (super admin vê tudo);
//   - salvar: qualquer um deles (super admin entra como alguém da unidade);
//   - editar e remover: quem salvou, a coordenação e a direção da unidade, o super admin.

const router = Router();
router.use(authenticate, authorize('super_admin', 'admin', 'pedagogico', 'professor'));

type User = NonNullable<AuthRequest['user']>;
class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
type Handler = (req: AuthRequest, res: Response) => Promise<unknown>;
function route(fn: Handler) {
  return async (req: AuthRequest, res: Response): Promise<void> => {
    try {
      await fn(req, res);
    } catch (err) {
      if (err instanceof HttpError) { res.status(err.status).json({ message: err.message }); return; }
      console.error(`${req.method} ${req.originalUrl.split('?')[0]}:`, err);
      res.status(500).json({ message: 'Não foi possível concluir a ação. Tente novamente.' });
    }
  };
}
function parse<T>(schema: z.ZodType<T>, body: unknown): T {
  const parsed = schema.safeParse(body ?? {});
  if (!parsed.success) throw new HttpError(400, parsed.error.issues[0]?.message ?? 'Dados inválidos.');
  return parsed.data;
}

const itemSchema = z.object({
  subject_id: z.uuid({ error: 'Escolha o componente curricular.' }),
  grade_level_id: z.uuid({ error: 'Escolha o ano ou série.' }),
  question: questionSchema,
});
const saveSchema = itemSchema.extend({
  source_exam_id: z.uuid({ error: 'Prova inválida.' }).nullable().optional().default(null),
});

/** Valida a questão para o banco: precisa estar pronta (com enunciado e resposta). */
function readyQuestion(raw: ExamQuestion): ExamQuestion {
  const q = cleanQuestion(raw);
  if (!q.prompt) throw new HttpError(400, 'A questão precisa de enunciado para ir ao banco.');
  const problem = questionProblem(q, 1);
  if (problem) throw new HttpError(400, problem.replace(/^Questão 1: /, ''));
  if (q.kind === 'multiple_choice' && (q.alternatives.length < 2 || !q.alternatives.some((a) => a.correct))) {
    throw new HttpError(400, 'Marque a alternativa correta antes de salvar no banco.');
  }
  if (q.kind === 'true_false' && q.true_false_items.length === 0) throw new HttpError(400, 'Inclua ao menos uma afirmação.');
  if (q.kind === 'multiple_questions' && q.sub_questions.length === 0) throw new HttpError(400, 'Inclua ao menos uma pergunta.');
  if (q.kind === 'complete' && !q.complete_text) throw new HttpError(400, 'Escreva o texto para completar.');
  return q;
}

const searchText = (q: ExamQuestion) => [
  q.prompt, q.support_text, q.complete_text, ...q.alternatives.map((a) => a.text),
  ...q.true_false_items.map((t) => t.text), ...q.sub_questions.map((s) => s.text),
].join(' ').slice(0, 20000);

async function checkSubjectGrade(schoolId: string, subjectId: string, gradeId: string, keepSubject?: string) {
  const s = await query(`SELECT 1 FROM subjects WHERE id = $1 AND school_id = $2${keepSubject === subjectId ? '' : ' AND active IS NOT FALSE'}`, [subjectId, schoolId]);
  if (!s.rows.length) throw new HttpError(400, 'Componente curricular não encontrado nesta unidade.');
  const g = await query('SELECT 1 FROM grade_levels WHERE id = $1', [gradeId]);
  if (!g.rows.length) throw new HttpError(400, 'Ano ou série não encontrado.');
}

const canEdit = (user: User, it: { creator_id: string | null; school_id: string }) =>
  user.role === 'super_admin' || it.creator_id === user.id
  || ((user.role === 'admin' || user.role === 'pedagogico') && it.school_id === user.schoolId);

function scope(user: User, params: unknown[]): string {
  if (user.role === 'super_admin') return 'TRUE';
  params.push(user.schoolId ?? null);
  return `b.school_id = $${params.length}`;
}

const semAcento = (expr: string) => `translate(lower(${expr}), 'áàâãäéèêëíìîïóòôõöúùûüçñ', 'aaaaaeeeeiiiiooooouuuucn')`;

const listQuery = z.object({
  q: z.string().trim().max(200).optional(),
  subject_id: z.uuid().optional().catch(undefined),
  grade_level_id: z.uuid().optional().catch(undefined),
  kind: z.enum(QUESTION_KINDS).optional().catch(undefined),
  bncc: z.string().trim().toUpperCase().max(20).optional(),
  mine: z.string().optional(),
  offset: z.coerce.number().int().min(0).max(100000).optional().catch(0),
});
const PAGE = 30;

// ── GET / — lista com filtros ────────────────────────────────
router.get('/', route(async (req, res) => {
  const user = req.user!;
  const f = listQuery.parse(req.query);
  const params: unknown[] = [];
  const where = [scope(user, params)];
  if (f.subject_id) { params.push(f.subject_id); where.push(`b.subject_id = $${params.length}`); }
  if (f.grade_level_id) { params.push(f.grade_level_id); where.push(`b.grade_level_id = $${params.length}`); }
  if (f.kind) { params.push(f.kind); where.push(`b.kind = $${params.length}`); }
  if (f.bncc) { params.push(`${f.bncc.replace(/[\\%_]/g, '\\$&')}%`); where.push(`EXISTS (SELECT 1 FROM unnest(b.skill_references) c WHERE c LIKE $${params.length})`); }
  if (f.mine === '1') { params.push(user.id); where.push(`b.creator_id = $${params.length}`); }
  if (f.q) { params.push(`%${f.q.replace(/[\\%_]/g, '\\$&')}%`); where.push(`${semAcento('b.search_text')} LIKE ${semAcento(`$${params.length}`)}`); }
  const w = where.join(' AND ');
  // Quantas questões o banco tem ao todo (para a tela explicar quando está vazio).
  const allParams: unknown[] = [];
  const all = await query(`SELECT COUNT(*)::int AS n FROM exam_question_bank b WHERE ${scope(user, allParams)}`, allParams);
  const total = await query(`SELECT COUNT(*)::int AS n FROM exam_question_bank b WHERE ${w}`, params);
  params.push(PAGE, f.offset ?? 0);
  const r = await query(
    `SELECT b.id, b.school_id, b.creator_id, b.subject_id, b.grade_level_id, b.question, b.usage_count, b.created_at, b.updated_at,
            b.source_exam_id, s.name AS subject_name, g.name AS grade_name, u.name AS creator_name, sc.name AS school_name
       FROM exam_question_bank b
       JOIN subjects s ON s.id = b.subject_id
       JOIN grade_levels g ON g.id = b.grade_level_id
       JOIN schools sc ON sc.id = b.school_id
       LEFT JOIN users u ON u.id = b.creator_id
      WHERE ${w}
      ORDER BY b.updated_at DESC
      LIMIT $${params.length - 1} OFFSET $${params.length}`, params);
  // Nada com esses filtros: diz onde estão as questões (componente e ano), para a tela oferecer o atalho.
  let groups: { subject_id: string; subject_name: string; grade_level_id: string; grade_name: string; n: number }[] = [];
  if (total.rows[0].n === 0 && all.rows[0].n > 0) {
    const gParams: unknown[] = [];
    const g = await query(
      `SELECT b.subject_id, s.name AS subject_name, b.grade_level_id, gl.name AS grade_name, COUNT(*)::int AS n
         FROM exam_question_bank b
         JOIN subjects s ON s.id = b.subject_id
         JOIN grade_levels gl ON gl.id = b.grade_level_id
        WHERE ${scope(user, gParams)}
        GROUP BY 1, 2, 3, 4 ORDER BY n DESC, s.name, gl.name LIMIT 6`, gParams);
    groups = g.rows;
  }
  res.json({
    total: total.rows[0].n,
    all: all.rows[0].n,
    groups,
    page_size: PAGE,
    items: r.rows.map(({ creator_id, school_id, ...it }) => ({ ...it, can_edit: canEdit(user, { creator_id, school_id }), mine: creator_id === user.id })),
  });
}));

// ── POST / — salva questão no banco (nova ou vinda de uma prova) ─
router.post('/', route(async (req, res) => {
  const user = req.user!;
  if (!user.schoolId) throw new HttpError(403, 'Para salvar no banco, entre como alguém da unidade.');
  const v = parse(saveSchema, req.body);
  const q = readyQuestion(v.question);
  await checkSubjectGrade(user.schoolId, v.subject_id, v.grade_level_id);
  if (v.source_exam_id) {
    // A prova tem de ser da unidade e visível para quem salva.
    const params: unknown[] = [v.source_exam_id, user.schoolId];
    let extra = '';
    if (user.role === 'professor') { params.push(user.id); extra = ' AND creator_id = $3'; }
    const e = await query(`SELECT 1 FROM school_exams WHERE id = $1 AND school_id = $2${extra}`, params);
    if (!e.rows.length) throw new HttpError(404, 'Prova não encontrada.');
    const up = await query(
      `UPDATE exam_question_bank SET subject_id = $3, grade_level_id = $4, kind = $5, question = $6::jsonb,
              skill_references = $7, search_text = $8
        WHERE source_exam_id = $1 AND source_question_id = $2 AND school_id = $9 RETURNING id`,
      [v.source_exam_id, q.id, v.subject_id, v.grade_level_id, q.kind, JSON.stringify(q), q.skill_references, searchText(q), user.schoolId]);
    if (up.rows[0]) { res.json({ id: up.rows[0].id, updated: true }); return; }
  }
  const r = await query(
    `INSERT INTO exam_question_bank (school_id, creator_id, subject_id, grade_level_id, kind, question, skill_references, search_text, source_exam_id, source_question_id)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, $9, $10) RETURNING id`,
    [user.schoolId, user.id, v.subject_id, v.grade_level_id, q.kind, JSON.stringify(q), q.skill_references, searchText(q),
      v.source_exam_id, v.source_exam_id ? q.id : null]);
  res.status(201).json({ id: r.rows[0].id, updated: false });
}));

// ── POST /usos — conta quantas vezes cada item foi usado em prova ─
router.post('/usos', route(async (req, res) => {
  const user = req.user!;
  const { ids } = parse(z.object({ ids: z.array(z.uuid()).min(1).max(100) }), req.body);
  const params: unknown[] = [[...new Set(ids)]];
  await query(`UPDATE exam_question_bank b SET usage_count = usage_count + 1 WHERE b.id = ANY($1::uuid[]) AND ${scope(user, params)}`, params);
  res.json({ ok: true });
}));

async function loadItem(user: User, id: string) {
  const params: unknown[] = [id];
  const r = await query(`SELECT b.id, b.school_id, b.creator_id, b.subject_id FROM exam_question_bank b WHERE b.id = $1 AND ${scope(user, params)}`, params);
  if (!r.rows[0]) throw new HttpError(404, 'Questão não encontrada no banco.');
  return r.rows[0] as { id: string; school_id: string; creator_id: string | null; subject_id: string };
}

// ── PUT /:id — edita ─────────────────────────────────────────
router.put('/:id', route(async (req, res) => {
  const user = req.user!;
  const it = await loadItem(user, String(req.params.id));
  if (!canEdit(user, it)) throw new HttpError(403, 'Só quem salvou a questão, a coordenação ou a direção podem editá-la.');
  const v = parse(itemSchema, req.body);
  const q = readyQuestion(v.question);
  await checkSubjectGrade(it.school_id, v.subject_id, v.grade_level_id, it.subject_id);
  await query(
    `UPDATE exam_question_bank SET subject_id = $2, grade_level_id = $3, kind = $4, question = $5::jsonb, skill_references = $6, search_text = $7
      WHERE id = $1`,
    [it.id, v.subject_id, v.grade_level_id, q.kind, JSON.stringify(q), q.skill_references, searchText(q)]);
  res.json({ message: 'Questão atualizada.' });
}));

// ── DELETE /:id ──────────────────────────────────────────────
router.delete('/:id', route(async (req, res) => {
  const user = req.user!;
  const it = await loadItem(user, String(req.params.id));
  if (!canEdit(user, it)) throw new HttpError(403, 'Só quem salvou a questão, a coordenação ou a direção podem removê-la.');
  await query('DELETE FROM exam_question_bank WHERE id = $1', [it.id]);
  res.json({ message: 'Questão removida do banco.' });
}));

export default router;
