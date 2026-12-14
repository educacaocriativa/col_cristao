import { Router, Response } from 'express';
import { z } from 'zod';
import { query, withTransaction } from '../config/database';
import { authenticate, authorize, AuthRequest } from '../middleware/auth';
import { MAX_QUESTIONS, QUESTION_KINDS, cleanQuestion, questionProblem, questionSchema } from '../utils/examQuestions';
import { DIFFICULTIES, generateExamQuestions } from '../utils/examGenerator';
import { GenerationError } from '../utils/questionGenerator';

// Construtor de provas (fase 1): o professor monta a prova em papel, questão por
// questão, e imprime a versão do aluno e a do professor (com gabarito).
//   - professor: cria e edita as próprias provas (turma, só as dele);
//   - pedagógico e direção: veem, criam e editam as provas da unidade;
//   - super admin: vê todas (para criar, entra como alguém da unidade);
//   - aluno e responsável: nada (a prova não pode vazar antes da aplicação).
// Excluir: quem criou, a direção da unidade ou o super admin.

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

// ── Validação ────────────────────────────────────────────────
const dateField = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Data inválida.')
  .refine((s) => !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().startsWith(s), 'Data inválida.');
const headerSchema = z.object({
  title: z.string({ error: 'Informe o título.' }).trim().min(1, 'Informe o título.').max(200, 'O título aceita no máximo 200 caracteres.'),
  subject_id: z.uuid({ error: 'Escolha o componente curricular.' }),
  grade_level_id: z.uuid({ error: 'Escolha o ano ou série.' }),
  class_id: z.uuid({ error: 'Turma inválida.' }).nullable().optional().default(null),
  exam_date: dateField.nullable().optional().default(null),
  instructions: z.string().trim().max(3000, 'As instruções aceitam no máximo 3000 caracteres.').optional().default(''),
});
const saveSchema = headerSchema.extend({
  version: z.number({ error: 'Versão da prova ausente. Recarregue a página.' }).int(),
  questions: z.array(questionSchema, { error: 'Lista de questões inválida.' }).max(MAX_QUESTIONS, `No máximo ${MAX_QUESTIONS} questões.`),
});

// ── Escopo ───────────────────────────────────────────────────
/** Turmas do professor (regente ou de alguma disciplina). */
const TEACHER_CLASSES = (p: string) => `(
  SELECT class_id FROM class_teachers WHERE teacher_id = ${p}
  UNION SELECT class_id FROM class_subjects WHERE teacher_id = ${p})`;

/** Provas (alias e) que o usuário vê. */
function examScope(user: User, params: unknown[]): string {
  if (user.role === 'super_admin') return 'TRUE';
  if (user.role === 'professor') {
    params.push(user.id);
    return `e.creator_id = $${params.length}`;
  }
  params.push(user.schoolId ?? null);
  return `e.school_id = $${params.length}`;
}

/**
 * Confere componente, ano e turma contra a unidade (e as turmas do professor).
 * `current` = valores já salvos: componente ou turma que foram desativados (ou
 * turma que o professor deixou) continuam valendo enquanto não forem trocados.
 */
async function checkHeader(
  user: User, schoolId: string, h: z.infer<typeof headerSchema>,
  current?: { subject_id: string; class_id: string | null },
): Promise<void> {
  const keepSubject = current?.subject_id === h.subject_id;
  const s = await query(`SELECT 1 FROM subjects WHERE id = $1 AND school_id = $2${keepSubject ? '' : ' AND active IS NOT FALSE'}`, [h.subject_id, schoolId]);
  if (!s.rows.length) throw new HttpError(400, 'Componente curricular não encontrado nesta unidade.');
  const g = await query('SELECT 1 FROM grade_levels WHERE id = $1', [h.grade_level_id]);
  if (!g.rows.length) throw new HttpError(400, 'Ano ou série não encontrado.');
  if (!h.class_id) return;
  const params: unknown[] = [h.class_id, schoolId];
  let extra = '';
  if (user.role === 'professor' && current?.class_id !== h.class_id) { params.push(user.id); extra = ` AND c.id IN ${TEACHER_CLASSES('$3')}`; }
  const c = await query(`SELECT c.grade_level_id FROM classes c WHERE c.id = $1 AND c.school_id = $2${extra}`, params);
  if (!c.rows[0]) throw new HttpError(400, user.role === 'professor' ? 'Escolha uma das suas turmas.' : 'Turma não encontrada nesta unidade.');
  if (c.rows[0].grade_level_id !== h.grade_level_id) throw new HttpError(400, 'A turma escolhida é de outro ano ou série.');
}

const SELECT = `
  SELECT e.id, e.school_id, e.title, e.subject_id, e.grade_level_id, e.class_id,
         to_char(e.exam_date, 'YYYY-MM-DD') AS exam_date, e.instructions, e.questions, e.version,
         e.creator_id, e.created_at, e.updated_at,
         s.name AS subject_name, g.name AS grade_name, g.max_alternatives, c.full_name AS class_name,
         sc.name AS school_name, u.name AS creator_name, ub.name AS updated_by_name
    FROM school_exams e
    JOIN subjects s ON s.id = e.subject_id
    JOIN grade_levels g ON g.id = e.grade_level_id
    JOIN schools sc ON sc.id = e.school_id
    LEFT JOIN classes c ON c.id = e.class_id
    LEFT JOIN users u ON u.id = e.creator_id
    LEFT JOIN users ub ON ub.id = e.updated_by`;

function canDelete(user: User, e: { creator_id: string | null; school_id: string }): boolean {
  return user.role === 'super_admin' || e.creator_id === user.id || (user.role === 'admin' && e.school_id === user.schoolId);
}

async function loadExam(user: User, id: unknown) {
  const params: unknown[] = [id];
  const r = await query(`${SELECT} WHERE e.id = $1 AND ${examScope(user, params)}`, params);
  if (!r.rows[0]) throw new HttpError(404, 'Prova não encontrada.');
  const exam = r.rows[0];
  return { ...exam, can_delete: canDelete(user, exam) };
}

// ── GET /opcoes — componentes, anos e turmas para o cabeçalho ─
router.get('/opcoes', route(async (req, res) => {
  const user = req.user!;
  // O super admin abre provas de qualquer unidade: usa a unidade da prova (?escola=).
  const escola = typeof req.query.escola === 'string' && z.uuid().safeParse(req.query.escola).success ? req.query.escola : null;
  const schoolId = user.role === 'super_admin' ? escola : user.schoolId;
  if (!schoolId) { res.json({ subjects: [], grades: [], classes: [] }); return; }
  const subjects = await query(
    `SELECT id, name FROM subjects WHERE school_id = $1 AND active IS NOT FALSE ORDER BY name`, [schoolId]);
  // Anos padrão + os anos das turmas desta unidade (anos criados para outras
  // unidades, como "1° ano" ou "Kids", não aparecem e não confundem a escolha).
  const grades = await query(
    `SELECT id, name, max_alternatives FROM grade_levels
      WHERE segment <> 'custom' OR name ~ '^Infantil (II|III|IV|V)$'
         OR id IN (SELECT grade_level_id FROM classes WHERE school_id = $1 AND active IS NOT FALSE)
      ORDER BY order_index, name`, [schoolId]);
  const params: unknown[] = [schoolId];
  let extra = '';
  if (user.role === 'professor') { params.push(user.id); extra = ` AND c.id IN ${TEACHER_CLASSES('$2')}`; }
  const classes = await query(
    `SELECT c.id, COALESCE(c.full_name, c.name) AS name, c.grade_level_id
       FROM classes c WHERE c.school_id = $1 AND c.active IS NOT FALSE${extra}
      ORDER BY 2`, params);
  res.json({ subjects: subjects.rows, grades: grades.rows, classes: classes.rows });
}));

// ── GET / — lista ────────────────────────────────────────────
router.get('/', route(async (req, res) => {
  const user = req.user!;
  const params: unknown[] = [];
  const r = await query(
    `SELECT e.id, e.title, to_char(e.exam_date, 'YYYY-MM-DD') AS exam_date, e.updated_at, e.creator_id, e.school_id,
            s.name AS subject_name, g.name AS grade_name, c.full_name AS class_name, u.name AS creator_name,
            sc.name AS school_name, jsonb_array_length(e.questions) AS question_count,
            COALESCE((SELECT SUM((q->>'value')::numeric) FROM jsonb_array_elements(e.questions) q
                       WHERE jsonb_typeof(q->'value') = 'number'), 0)::float8 AS total_value
       FROM school_exams e
       JOIN subjects s ON s.id = e.subject_id
       JOIN grade_levels g ON g.id = e.grade_level_id
       JOIN schools sc ON sc.id = e.school_id
       LEFT JOIN classes c ON c.id = e.class_id
       LEFT JOIN users u ON u.id = e.creator_id
      WHERE ${examScope(user, params)}
      ORDER BY e.updated_at DESC LIMIT 1000`, params);
  res.json(r.rows.map(({ creator_id, school_id, ...row }) => ({ ...row, can_delete: canDelete(user, { creator_id, school_id }) })));
}));

// ── POST / — nova prova ──────────────────────────────────────
router.post('/', route(async (req, res) => {
  const user = req.user!;
  if (!user.schoolId) throw new HttpError(403, 'Para criar uma prova, entre como alguém da unidade.');
  const h = parse(headerSchema, req.body);
  await checkHeader(user, user.schoolId, h);
  const r = await query(
    `INSERT INTO school_exams (school_id, creator_id, updated_by, title, subject_id, grade_level_id, class_id, exam_date, instructions)
     VALUES ($1, $2, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
    [user.schoolId, user.id, h.title, h.subject_id, h.grade_level_id, h.class_id, h.exam_date, h.instructions]);
  res.status(201).json({ id: r.rows[0].id });
}));

// ── POST /gerar — questões com IA para uma prova ─────────────
// Não grava nada: devolve as questões para o professor escolher quais inserir.
const AI_LIMIT_PER_HOUR = 30;
const aiUsage = new Map<string, number[]>(); // userId → horários das gerações (memória)
const SEGMENT_LABEL: Record<string, string> = {
  infantil: 'Educação Infantil', fundamental_i: 'Ensino Fundamental I', fundamental_ii: 'Ensino Fundamental II', medio: 'Ensino Médio',
};
const optText = (max: number, label: string) =>
  z.string().trim().max(max, `${label}: no máximo ${max} caracteres.`).optional().default('');
const genSchema = z.object({
  exam_id: z.uuid({ error: 'Prova inválida.' }),
  theme: z.string({ error: 'Informe o tema.' }).trim().min(3, 'Descreva o tema (pelo menos 3 letras).').max(500, 'O tema aceita no máximo 500 caracteres.'),
  quantity: z.number({ error: 'Escolha a quantidade.' }).int().min(1, 'Escolha de 1 a 10 questões.').max(10, 'Escolha de 1 a 10 questões.'),
  kinds: z.array(z.enum(QUESTION_KINDS, { error: 'Tipo de questão inválido.' }), { error: 'Selecione pelo menos um tipo de questão.' }).min(1, 'Selecione pelo menos um tipo de questão.').max(6),
  difficulty: z.enum(DIFFICULTIES, { error: 'Dificuldade inválida.' }).optional().default('mista'),
  content: optText(2000, 'Conteúdo'),
  objective: optText(1000, 'Objetivo pedagógico'),
  support_text: optText(6000, 'Texto de apoio'),
  instructions: optText(1000, 'Orientações adicionais'),
  bncc: z.array(z.string().trim().toUpperCase().regex(/^[A-Z0-9]{4,15}$/, 'Código BNCC inválido.')).max(10, 'No máximo 10 habilidades da BNCC.').optional().default([]),
  christian_worldview: z.boolean().optional().default(false),
  neurodiversity: z.boolean().optional().default(false),
});

router.post('/gerar', route(async (req, res) => {
  const user = req.user!;
  const v = parse(genSchema, req.body);
  const params: unknown[] = [v.exam_id];
  const r = await query(
    `SELECT s.name AS subject_name, g.name AS grade_name, g.segment, g.max_alternatives
       FROM school_exams e JOIN subjects s ON s.id = e.subject_id JOIN grade_levels g ON g.id = e.grade_level_id
      WHERE e.id = $1 AND ${examScope(user, params)}`, params);
  const info = r.rows[0];
  if (!info) throw new HttpError(404, 'Prova não encontrada.');

  // Limite por pessoa, para controlar o custo.
  const now = Date.now();
  const recent = (aiUsage.get(user.id) ?? []).filter((t) => now - t < 3600_000);
  if (recent.length >= AI_LIMIT_PER_HOUR) {
    throw new HttpError(429, `Você já gerou ${AI_LIMIT_PER_HOUR} vezes na última hora. Tente de novo mais tarde.`);
  }

  const codes = [...new Set(v.bncc)];
  const chosen = codes.length
    ? await query('SELECT DISTINCT ON (code) code, description FROM bncc_skills WHERE code = ANY($1)', [codes])
    : { rows: [] as { code: string; description: string }[] };
  const described = new Map(chosen.rows.map((x) => [x.code, x.description]));
  const hints = codes.length ? { rows: [] } : await query(
    `SELECT code, description FROM bncc_skills
      WHERE grade_level ILIKE $1 AND (LOWER(subject_area) = LOWER($2) OR LOWER(component) = LOWER($2))
      ORDER BY code LIMIT 60`, [info.grade_name, info.subject_name]);

  recent.push(now);
  aiUsage.set(user.id, recent);
  try {
    const out = await generateExamQuestions({
      subjectName: info.subject_name,
      gradeName: info.grade_name,
      segment: SEGMENT_LABEL[info.segment as string] ?? null,
      theme: v.theme, quantity: v.quantity, kinds: v.kinds, difficulty: v.difficulty,
      content: v.content, objective: v.objective, supportText: v.support_text, instructions: v.instructions,
      alternativesCount: Math.min(5, Math.max(3, Number(info.max_alternatives) || 4)),
      christianWorldview: v.christian_worldview, neurodiversity: v.neurodiversity,
      chosenSkills: codes.map((code) => ({ code, description: described.get(code) ?? null })),
      bnccHints: hints.rows as { code: string; description: string }[],
    });
    // O texto de apoio do professor vai junto na primeira questão gerada.
    if (v.support_text && out.questions[0]) out.questions[0].support_text = v.support_text;
    res.json(out);
  } catch (err) {
    if (err instanceof GenerationError) throw new HttpError(err.status, err.message);
    throw err;
  }
}));

// ── GET /:id ─────────────────────────────────────────────────
router.get('/:id', route(async (req, res) => {
  res.setHeader('Cache-Control', 'private, no-store');
  res.json(await loadExam(req.user!, req.params.id));
}));

// ── PUT /:id — salva cabeçalho e questões ────────────────────
// `version` evita que duas pessoas salvando juntas apaguem o trabalho uma da outra.
router.put('/:id', route(async (req, res) => {
  const user = req.user!;
  const v = parse(saveSchema, req.body);
  const questions = v.questions.map(cleanQuestion);
  const ids = new Set(questions.map((q) => q.id));
  if (ids.size !== questions.length) throw new HttpError(400, 'Há questões repetidas na prova.');
  for (const [i, q] of questions.entries()) {
    const problem = questionProblem(q, i + 1);
    if (problem) throw new HttpError(400, problem);
  }
  const saved = await withTransaction(async (client) => {
    const params: unknown[] = [req.params.id];
    const cur = await client.query(`SELECT e.school_id, e.version, e.subject_id, e.class_id FROM school_exams e WHERE e.id = $1 AND ${examScope(user, params)} FOR UPDATE`, params);
    const exam = cur.rows[0];
    if (!exam) throw new HttpError(404, 'Prova não encontrada.');
    if (exam.version !== v.version) throw new HttpError(409, 'Esta prova foi alterada em outra tela. Recarregue a página para ver a versão atual.');
    await checkHeader(user, exam.school_id, v, exam);
    const r = await client.query(
      `UPDATE school_exams SET title = $2, subject_id = $3, grade_level_id = $4, class_id = $5, exam_date = $6,
              instructions = $7, questions = $8::jsonb, version = version + 1, updated_by = $9
        WHERE id = $1 RETURNING version, updated_at`,
      [req.params.id, v.title, v.subject_id, v.grade_level_id, v.class_id, v.exam_date, v.instructions, JSON.stringify(questions), user.id]);
    return r.rows[0];
  });
  res.json(saved);
}));

// ── POST /:id/duplicar ───────────────────────────────────────
router.post('/:id/duplicar', route(async (req, res) => {
  const user = req.user!;
  const exam = await loadExam(user, req.params.id);
  if (!user.schoolId || user.schoolId !== exam.school_id) throw new HttpError(403, 'Só dá para duplicar provas da sua unidade.');
  // A turma só vai junto se o professor também der aula nela.
  let classId: string | null = exam.class_id;
  if (classId && user.role === 'professor') {
    const c = await query(`SELECT 1 WHERE $1::uuid IN ${TEACHER_CLASSES('$2')}`, [classId, user.id]);
    if (!c.rows.length) classId = null;
  }
  const title = `${exam.title} (cópia)`.slice(0, 200);
  const r = await query(
    `INSERT INTO school_exams (school_id, creator_id, updated_by, title, subject_id, grade_level_id, class_id, exam_date, instructions, questions)
     VALUES ($1, $2, $2, $3, $4, $5, $6, $7, $8, $9::jsonb) RETURNING id`,
    [exam.school_id, user.id, title, exam.subject_id, exam.grade_level_id, classId, exam.exam_date, exam.instructions, JSON.stringify(exam.questions)]);
  res.status(201).json({ id: r.rows[0].id });
}));

// ── DELETE /:id ──────────────────────────────────────────────
router.delete('/:id', route(async (req, res) => {
  const user = req.user!;
  const exam = await loadExam(user, req.params.id);
  if (!exam.can_delete) throw new HttpError(403, 'Só quem criou a prova ou a direção pode excluí-la.');
  await query('DELETE FROM school_exams WHERE id = $1', [req.params.id]);
  res.json({ message: 'Prova excluída.' });
}));

export default router;
