import { Router, Response, NextFunction } from 'express';
import multer from 'multer';
import zlib from 'zlib';
import { z } from 'zod';
import { query, withTransaction } from '../config/database';
import { authenticate, authorize, AuthRequest } from '../middleware/auth';
import { MAX_QUESTIONS, QUESTION_KINDS, cleanQuestion, questionProblem, questionSchema } from '../utils/examQuestions';
import { DIFFICULTIES, generateExamQuestions } from '../utils/examGenerator';
import { importExamQuestions, type ImportFile } from '../utils/examImport';
import { GenerationError } from '../utils/questionGenerator';
import { adaptExam, buildPlan, perfilLabel } from '../utils/examAdaptation';
import { normalizeConditions, type Condition, type PeiContent } from '../utils/pei';

// Construtor de provas (fase 1): o professor monta a prova em papel, questão por
// questão, e imprime a versão do aluno e a do professor (com gabarito).
//   - professor: cria e edita as próprias provas (turma, só as dele);
//   - pedagógico e direção: veem, criam e editam as provas da unidade;
//   - super admin: vê todas (para criar, entra como alguém da unidade);
//   - aluno e responsável: nada (a prova não pode vazar antes da aplicação).
// Excluir: quem criou, a direção da unidade ou o super admin.
// Fase 4: aprovação da coordenação (a direção liga por unidade) e pacote da turma.
// Fase 5: importar prova de PDF ou foto (a IA lê; nada é guardado).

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
  /** Só na versão adaptada: o roteiro "O que você vai fazer nesta prova". */
  roteiro: z.array(z.string().trim().max(200, 'Cada passo do roteiro aceita no máximo 200 caracteres.'))
    .max(8, 'O roteiro aceita no máximo 8 passos.').optional(),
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
    // As dele e as versões adaptadas das provas dele (mesmo que outra pessoa tenha gerado).
    return `(e.creator_id = $${params.length} OR e.base_exam_id IN (SELECT id FROM school_exams WHERE creator_id = $${params.length}))`;
  }
  params.push(user.schoolId ?? null);
  return `e.school_id = $${params.length}`;
}

/** Coordenação ou direção da unidade: aprovam provas (nunca a própria). */
const isApprover = (user: User, schoolId: string) =>
  (user.role === 'pedagogico' || user.role === 'admin') && !!user.schoolId && user.schoolId === schoolId;

const LOCKED_BASE = (status: string | null | undefined) => status === 'pending' || status === 'approved';
const ADAPT_LOCKED = 'A prova original está enviada ou aprovada pela coordenação, então as versões adaptadas ficam travadas. Para mudar, reabra (ou cancele o envio) da prova original.';
const REVIEW_BLOCK = 'Esta prova adaptada ainda não foi revisada. Abra a prova, confira as mudanças e confirme a revisão para liberar a impressão.';
/**
 * Por que a prova não pode ser impressa agora (null = pode).
 *   - versão adaptada: só depois da revisão humana;
 *   - aprovação ligada na unidade: só aprovada (a adaptada segue a original).
 *     Coordenação e direção imprimem para conferir antes de aprovar.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function printBlock(user: User, e: Record<string, any>): string | null {
  if (e.is_adapted && !e.review_ok) return REVIEW_BLOCK;
  return approvalBlock(user, e);
}
/** Só a parte da aprovação (a tela confere a revisão por conta própria). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function approvalBlock(user: User, e: Record<string, any>): string | null {
  if (!e.approval_required || user.role === 'super_admin') return null;
  // Quem aprova imprime para conferir — menos a própria prova (ninguém aprova a própria).
  const author = e.is_adapted ? e.base_creator_id : e.creator_id;
  if (isApprover(user, e.school_id) && author !== user.id) return null;
  if (e.is_adapted) {
    if (!e.base_exam_id) return 'A prova original desta versão adaptada foi excluída. Com a aprovação da coordenação ligada, ela não pode ser impressa.';
    return e.base_approved_ok ? null : 'A prova original ainda não foi aprovada pela coordenação. A versão adaptada libera junto com ela.';
  }
  return e.approved_ok ? null : 'Esta prova ainda não foi aprovada pela coordenação. Envie para aprovação: a impressão libera quando ela for aprovada.';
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
         e.base_exam_id, e.adapted_for_student_id, e.adaptation, e.reviewed_version, e.reviewed_at,
         (e.base_exam_id IS NOT NULL OR e.adapted_for_student_id IS NOT NULL) AS is_adapted,
         (e.reviewed_version IS NOT NULL AND e.reviewed_version = e.version) AS review_ok,
         st.name AS student_name, be.title AS base_title, ur.name AS reviewed_by_name,
         e.status, e.approved_version, e.status_at, e.status_comment, usb.name AS status_by_name,
         (e.status = 'approved' AND e.approved_version = e.version) AS approved_ok,
         sc.exam_approval_required AS approval_required,
         be.status AS base_status, be.creator_id AS base_creator_id, (be.status = 'approved' AND be.approved_version = be.version) AS base_approved_ok,
         s.name AS subject_name, g.name AS grade_name, g.max_alternatives, c.full_name AS class_name,
         sc.name AS school_name, u.name AS creator_name, ub.name AS updated_by_name
    FROM school_exams e
    JOIN subjects s ON s.id = e.subject_id
    JOIN grade_levels g ON g.id = e.grade_level_id
    JOIN schools sc ON sc.id = e.school_id
    LEFT JOIN classes c ON c.id = e.class_id
    LEFT JOIN users u ON u.id = e.creator_id
    LEFT JOIN users ub ON ub.id = e.updated_by
    LEFT JOIN users st ON st.id = e.adapted_for_student_id
    LEFT JOIN users ur ON ur.id = e.reviewed_by
    LEFT JOIN school_exams be ON be.id = e.base_exam_id
    LEFT JOIN users usb ON usb.id = e.status_by`;

function canDelete(user: User, e: { creator_id: string | null; school_id: string }): boolean {
  return user.role === 'super_admin' || e.creator_id === user.id || (user.role === 'admin' && e.school_id === user.schoolId);
}

async function loadExam(user: User, id: unknown) {
  const params: unknown[] = [id];
  const r = await query(`${SELECT} WHERE e.id = $1 AND ${examScope(user, params)}`, params);
  if (!r.rows[0]) throw new HttpError(404, 'Prova não encontrada.');
  const exam = r.rows[0];
  return {
    ...exam,
    can_delete: canDelete(user, exam),
    can_approve: !exam.is_adapted && isApprover(user, exam.school_id) && exam.creator_id !== user.id,
    can_flow: !exam.is_adapted && !!user.schoolId && user.schoolId === exam.school_id,
    /** Cancelar envio / reabrir: quem criou, a coordenação ou a direção. */
    can_manage: !exam.is_adapted && !!user.schoolId && user.schoolId === exam.school_id
      && (exam.creator_id === user.id || isApprover(user, exam.school_id)),
    print_block: printBlock(user, exam),
    approval_block: approvalBlock(user, exam),
  };
}

// ── GET /opcoes — componentes, anos e turmas para o cabeçalho ─
router.get('/opcoes', route(async (req, res) => {
  const user = req.user!;
  // O super admin abre provas de qualquer unidade: usa a unidade da prova (?escola=).
  const escola = typeof req.query.escola === 'string' && z.uuid().safeParse(req.query.escola).success ? req.query.escola : null;
  const schoolId = user.role === 'super_admin' ? escola : user.schoolId;
  if (!schoolId) { res.json({ subjects: [], grades: [], classes: [], approval_required: false }); return; }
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
  const sc = await query('SELECT exam_approval_required FROM schools WHERE id = $1', [schoolId]);
  res.json({ subjects: subjects.rows, grades: grades.rows, classes: classes.rows, approval_required: !!sc.rows[0]?.exam_approval_required });
}));

// ── GET / — lista ────────────────────────────────────────────
router.get('/', route(async (req, res) => {
  const user = req.user!;
  const params: unknown[] = [];
  const r = await query(
    `SELECT e.id, e.title, to_char(e.exam_date, 'YYYY-MM-DD') AS exam_date, e.updated_at, e.creator_id, e.school_id,
            s.name AS subject_name, g.name AS grade_name, c.full_name AS class_name, u.name AS creator_name,
            sc.name AS school_name, jsonb_array_length(e.questions) AS question_count,
            e.base_exam_id, st.name AS student_name,
            (e.base_exam_id IS NOT NULL OR e.adapted_for_student_id IS NOT NULL) AS is_adapted,
            (e.reviewed_version IS NOT NULL AND e.reviewed_version = e.version) AS review_ok,
            (SELECT COUNT(*)::int FROM school_exams a WHERE a.base_exam_id = e.id) AS adapted_count,
            e.status, (e.status = 'approved' AND e.approved_version = e.version) AS approved_ok,
            COALESCE((SELECT SUM((q->>'value')::numeric) FROM jsonb_array_elements(e.questions) q
                       WHERE jsonb_typeof(q->'value') = 'number'), 0)::float8 AS total_value
       FROM school_exams e
       JOIN subjects s ON s.id = e.subject_id
       JOIN grade_levels g ON g.id = e.grade_level_id
       JOIN schools sc ON sc.id = e.school_id
       LEFT JOIN classes c ON c.id = e.class_id
       LEFT JOIN users u ON u.id = e.creator_id
       LEFT JOIN users st ON st.id = e.adapted_for_student_id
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

// ── Importar de PDF ou foto (fase 5) ─────────────────────────
// Os arquivos ficam só na memória durante a leitura: nada vai para o disco.
const IMPORT_MAX_FILES = 10;
const IMPORT_MAX_MB = 15;
const importUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: IMPORT_MAX_MB * 1024 * 1024, files: IMPORT_MAX_FILES } });
function uploadImport(req: AuthRequest, res: Response, next: NextFunction): void {
  importUpload.array('arquivos', IMPORT_MAX_FILES)(req, res, (err: unknown) => {
    if (!err) return next();
    if (err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE') { res.status(413).json({ message: `Arquivo muito grande. Limite: ${IMPORT_MAX_MB} MB por arquivo.` }); return; }
    if (err instanceof multer.MulterError && (err.code === 'LIMIT_FILE_COUNT' || err.code === 'LIMIT_UNEXPECTED_FILE')) { res.status(400).json({ message: `Envie no máximo ${IMPORT_MAX_FILES} fotos por vez.` }); return; }
    res.status(400).json({ message: 'Não foi possível receber os arquivos.' });
  });
}
/** Tipo pelo conteúdo (não confia na extensão nem no tipo que o navegador diz). */
function sniff(b: Buffer): ImportFile['mime'] | null {
  if (b.length > 4 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length > 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (b.length > 12 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  if (b.length > 5 && b.toString('latin1', 0, 5) === '%PDF-') return 'application/pdf';
  return null;
}
const countPageObjs = (s: string) => (s.match(/\/Type\s*\/Page(?![a-zA-Z])/g) ?? []).length;
/**
 * Páginas do PDF: conta os objetos /Type /Page, inclusive os que ficam
 * compactados em "object streams" (comum em PDF do Word e do Google Docs).
 * Devolve 0 se não deu para contar (ex.: PDF com senha).
 */
function pdfPages(b: Buffer): number {
  let n = countPageObjs(b.toString('latin1'));
  for (let pos = 0; ;) {
    const s = b.indexOf('stream', pos, 'latin1');
    if (s < 0) break;
    pos = s + 6;
    if (s >= 3 && b.toString('latin1', s - 3, s) === 'end') continue;
    const head = b.toString('latin1', Math.max(0, s - 400), s);
    const dict = head.slice(head.lastIndexOf(' obj'));
    let start = pos;
    if (b[start] === 0x0d) start++;
    if (b[start] === 0x0a) start++;
    const end = b.indexOf('endstream', start, 'latin1');
    if (end < 0) break;
    pos = end + 9;
    if (!/\/Type\s*\/ObjStm/.test(dict) || !/\/FlateDecode/.test(dict)) continue;
    try {
      n += countPageObjs(zlib.inflateSync(b.subarray(start, end), { finishFlush: zlib.constants.Z_SYNC_FLUSH }).toString('latin1'));
    } catch { /* stream ilegível: ignora */ }
  }
  return n;
}

// POST /:id/importar — lê a prova (fotos ou um PDF) e devolve as questões para conferir.
router.post('/:id/importar', uploadImport, route(async (req, res) => {
  const user = req.user!;
  const exam = await loadExam(user, req.params.id);
  if (exam.is_adapted) throw new HttpError(400, 'Importe na prova original; a versão adaptada é gerada a partir dela.');
  const raw = (req.files ?? []) as Express.Multer.File[];
  if (!raw.length) throw new HttpError(400, 'Escolha as fotos ou o PDF da prova.');
  const files: ImportFile[] = [];
  for (const f of raw) {
    const mime = sniff(f.buffer);
    if (!mime) throw new HttpError(400, `"${f.originalname}" não é foto (JPG, PNG, WEBP) nem PDF.`);
    if (mime !== 'application/pdf' && f.size > 5 * 1024 * 1024) throw new HttpError(413, `A foto "${f.originalname}" passa de 5 MB. Tire a foto de novo ou diminua o tamanho.`);
    files.push({ mime, data: f.buffer });
  }
  const pdfs = files.filter((f) => f.mime === 'application/pdf');
  if (pdfs.length && files.length > 1) throw new HttpError(400, 'Envie um PDF sozinho, ou só fotos.');
  if (pdfs.length) {
    const pages = pdfPages(pdfs[0].data);
    if (pages > 20) throw new HttpError(400, 'O PDF tem mais de 20 páginas. Envie só as páginas da prova.');
    // Sem conseguir contar (PDF com senha ou fora do padrão): só aceita PDF pequeno.
    if (pages === 0 && pdfs[0].data.length > 5 * 1024 * 1024) throw new HttpError(400, 'Não consegui ler este PDF. Confira se ele não tem senha, ou envie fotos das páginas.');
  }

  const now = Date.now();
  const recent = (aiUsage.get(user.id) ?? []).filter((t) => now - t < 3600_000);
  if (recent.length >= AI_LIMIT_PER_HOUR) throw new HttpError(429, `Você já usou a IA ${AI_LIMIT_PER_HOUR} vezes na última hora. Tente de novo mais tarde.`);
  recent.push(now);
  aiUsage.set(user.id, recent);

  const hints = await query(
    `SELECT code, description FROM bncc_skills
      WHERE grade_level ILIKE $1 AND (LOWER(subject_area) = LOWER($2) OR LOWER(component) = LOWER($2))
      ORDER BY code LIMIT 60`, [exam.grade_name, exam.subject_name]);
  try {
    const out = await importExamQuestions({
      files, subjectName: exam.subject_name, gradeName: exam.grade_name,
      bnccHints: hints.rows as { code: string; description: string }[],
    });
    res.json(out);
  } catch (err) {
    if (err instanceof GenerationError) throw new HttpError(err.status, err.message);
    throw err;
  }
}));

// ── Prova adaptada pelo PEI (fase 3) ─────────────────────────
/** Alunos (alias u) que o usuário pode ver no PEI — mesma regra da rota do PEI. */
function studentScope(user: User, params: unknown[]): string {
  if (user.role === 'super_admin') return 'TRUE';
  if (user.role === 'admin' || user.role === 'pedagogico') {
    params.push(user.schoolId ?? null);
    return `u.school_id = $${params.length}`;
  }
  params.push(user.id);
  return `u.id IN (SELECT cs.student_id FROM class_students cs WHERE cs.active = true AND cs.class_id IN ${TEACHER_CLASSES(`$${params.length}`)})`;
}

/** Alunos com PEI que podem receber versão adaptada desta prova. */
async function peiStudents(user: User, exam: { id: string; school_id: string; class_id: string | null }, studentId?: string) {
  const params: unknown[] = [exam.school_id, exam.id];
  const where = [`u.school_id = $1`, `u.role = 'aluno'`, `u.deleted_at IS NULL`, studentScope(user, params)];
  if (exam.class_id) {
    params.push(exam.class_id);
    where.push(`u.id IN (SELECT student_id FROM class_students WHERE class_id = $${params.length} AND active = true)`);
  }
  if (studentId) { params.push(studentId); where.push(`u.id = $${params.length}`); }
  const r = await query(
    `SELECT u.id, u.name, p.condition, p.extra_conditions, p.content,
            a.id AS adapted_id, (a.reviewed_version IS NOT NULL AND a.reviewed_version = a.version) AS review_ok,
            (SELECT string_agg(c.full_name, ', ' ORDER BY c.full_name) FROM class_students cs JOIN classes c ON c.id = cs.class_id AND c.active = true
              WHERE cs.student_id = u.id AND cs.active = true) AS classes
       FROM users u
       JOIN student_peis p ON p.student_id = u.id
       LEFT JOIN school_exams a ON a.base_exam_id = $2 AND a.adapted_for_student_id = u.id
      WHERE ${where.join(' AND ')}
      ORDER BY u.name`, params);
  return r.rows.map((row) => {
    const { condition, extra_conditions } = normalizeConditions(row.condition as Condition, row.extra_conditions);
    const plan = buildPlan(condition, extra_conditions, (row.content ?? {}) as PeiContent);
    return { ...row, plan };
  });
}

// GET /:id/adaptacoes — alunos com PEI e as versões adaptadas já geradas.
router.get('/:id/adaptacoes', route(async (req, res) => {
  const user = req.user!;
  const exam = await loadExam(user, req.params.id);
  if (exam.is_adapted) { res.json({ students: [] }); return; }
  const students = await peiStudents(user, exam);
  res.json({
    students: students.map((s) => ({
      id: s.id, name: s.name, classes: s.classes, adapted_id: s.adapted_id, review_ok: !!s.review_ok,
      conditions: s.plan.conditions, perfil: perfilLabel(s.plan.perfil),
      adaptations: s.plan.acesso.length + s.plan.significativas.length,
    })),
  });
}));

// POST /:id/adaptar — gera (ou gera de novo) a versão adaptada para um aluno.
router.post('/:id/adaptar', route(async (req, res) => {
  const user = req.user!;
  const { student_id } = parse(z.object({ student_id: z.uuid({ error: 'Escolha o aluno.' }) }), req.body);
  const exam = await loadExam(user, req.params.id);
  if (exam.is_adapted) throw new HttpError(400, 'Esta já é uma versão adaptada. Adapte a partir da prova original.');
  if (!user.schoolId || user.schoolId !== exam.school_id) throw new HttpError(403, 'Para adaptar, entre como alguém da unidade.');
  if (LOCKED_BASE(exam.status)) throw new HttpError(423, 'A prova está enviada ou aprovada pela coordenação. Para gerar versões adaptadas, reabra (ou cancele o envio) primeiro.');
  const questions = (exam.questions ?? []).map((q: unknown) => questionSchema.parse(q));
  if (!questions.length) throw new HttpError(400, 'A prova ainda não tem questões para adaptar.');
  const semEnunciado = questions.findIndex((q: z.infer<typeof questionSchema>) => !q.prompt);
  if (semEnunciado >= 0) throw new HttpError(400, `Complete a prova antes de adaptar: a questão ${semEnunciado + 1} está sem enunciado.`);
  const [student] = await peiStudents(user, exam, student_id);
  if (!student) throw new HttpError(404, 'Aluno com PEI não encontrado para esta prova.');

  const now = Date.now();
  const recent = (aiUsage.get(user.id) ?? []).filter((t) => now - t < 3600_000);
  if (recent.length >= AI_LIMIT_PER_HOUR) throw new HttpError(429, `Você já usou a IA ${AI_LIMIT_PER_HOUR} vezes na última hora. Tente de novo mais tarde.`);
  recent.push(now);
  aiUsage.set(user.id, recent);

  const content = (student.content ?? {}) as PeiContent;
  const essential = [...new Set((content.objetivos ?? []).flatMap((o) => o.bncc))].slice(0, 30);
  let out;
  try {
    out = await adaptExam({ subjectName: exam.subject_name, gradeName: exam.grade_name, plan: student.plan, essentialSkills: essential, questions });
  } catch (err) {
    if (err instanceof GenerationError) throw new HttpError(err.status, err.message);
    throw err;
  }
  const adaptation = { plan: student.plan, report: out.report, perfil_label: perfilLabel(student.plan.perfil), generated_at: new Date().toISOString() };
  // O título vira o nome do PDF: sem o nome do aluno (circula por WhatsApp/e-mail).
  const r = await withTransaction(async (client) => {
    // Trava a original: duas gerações juntas não pegam o mesmo número.
    const lock = await client.query('SELECT status FROM school_exams WHERE id = $1 FOR UPDATE', [exam.id]);
    if (LOCKED_BASE(lock.rows[0]?.status)) throw new HttpError(423, 'A prova foi enviada para aprovação enquanto a versão era gerada. Reabra (ou cancele o envio) para gerar versões adaptadas.');
    const seq = await client.query(
      `SELECT COALESCE(MAX(NULLIF(substring(title from 'versão adaptada ([0-9]+)$'), '')::int), 0) + 1 AS n
         FROM school_exams WHERE base_exam_id = $1`, [exam.id]);
    const title = `${exam.title} — versão adaptada ${seq.rows[0].n}`.slice(0, 200);
    return client.query(
    `INSERT INTO school_exams (school_id, creator_id, updated_by, title, subject_id, grade_level_id, class_id, exam_date, instructions,
                               questions, base_exam_id, adapted_for_student_id, adaptation)
     VALUES ($1, $2, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10, $11, $12::jsonb)
     ON CONFLICT (base_exam_id, adapted_for_student_id) WHERE base_exam_id IS NOT NULL AND adapted_for_student_id IS NOT NULL
     DO UPDATE SET questions = EXCLUDED.questions, adaptation = EXCLUDED.adaptation,
                   instructions = EXCLUDED.instructions, exam_date = EXCLUDED.exam_date, updated_by = EXCLUDED.updated_by,
                   version = school_exams.version + 1, reviewed_version = NULL, reviewed_at = NULL, reviewed_by = NULL
     RETURNING id, (xmax <> 0) AS replaced`,
    [exam.school_id, user.id, title, exam.subject_id, exam.grade_level_id, exam.class_id, exam.exam_date, exam.instructions,
      JSON.stringify(out.questions), exam.id, student.id, JSON.stringify(adaptation)]);
  });
  res.status(201).json({ id: r.rows[0].id, replaced: r.rows[0].replaced });
}));

// POST /:id/revisao — declaração de revisão humana (libera a impressão desta versão).
router.post('/:id/revisao', route(async (req, res) => {
  const user = req.user!;
  const v = parse(z.object({
    version: z.number({ error: 'Versão da prova ausente. Recarregue a página.' }).int(),
    declaration: z.literal(true, { error: 'Marque a declaração de revisão.' }),
  }), req.body);
  const exam = await loadExam(user, req.params.id);
  if (!exam.is_adapted) throw new HttpError(400, 'Só a versão adaptada precisa de revisão.');
  const r = await query(
    `UPDATE school_exams SET reviewed_version = version, reviewed_at = NOW(), reviewed_by = $2
      WHERE id = $1 AND version = $3 RETURNING reviewed_at`, [exam.id, user.id, v.version]);
  if (!r.rows[0]) throw new HttpError(409, 'A prova mudou depois que você abriu. Recarregue a página e revise de novo.');
  res.json({ reviewed_at: r.rows[0].reviewed_at });
}));

// GET /:id/impressao — a prova para imprimir. Versão adaptada só depois de revisada.
router.get('/:id/impressao', route(async (req, res) => {
  res.setHeader('Cache-Control', 'private, no-store');
  const exam = await loadExam(req.user!, req.params.id);
  if (exam.print_block) throw new HttpError(409, exam.print_block);
  res.json(exam);
}));

// ── Aprovação da coordenação (fase 4) ────────────────────────
// GET/PUT /config — a direção liga ou desliga a aprovação na unidade.
router.get('/config', route(async (req, res) => {
  const user = req.user!;
  if (!user.schoolId) { res.json({ approval_required: false, can_edit: false }); return; }
  const r = await query('SELECT exam_approval_required FROM schools WHERE id = $1', [user.schoolId]);
  res.json({ approval_required: !!r.rows[0]?.exam_approval_required, can_edit: user.role === 'admin' });
}));

router.put('/config', route(async (req, res) => {
  const user = req.user!;
  if (user.role !== 'admin' || !user.schoolId) throw new HttpError(403, 'Só a direção da unidade muda essa configuração.');
  const v = parse(z.object({ approval_required: z.boolean({ error: 'Informe se a aprovação é obrigatória.' }) }), req.body);
  await query('UPDATE schools SET exam_approval_required = $2 WHERE id = $1', [user.schoolId, v.approval_required]);
  res.json({ approval_required: v.approval_required });
}));

type Action = 'submitted' | 'cancelled' | 'approved' | 'returned' | 'reopened';
/** Muda o status (só se ainda estiver num dos `from`) e registra no histórico. */
async function transition(
  examId: string, from: string[], to: string, actor: string, action: Action,
  opts: { version?: number; comment?: string | null; approve?: boolean } = {},
): Promise<boolean> {
  return withTransaction(async (client) => {
    const params: unknown[] = [examId, from, to, actor, opts.comment ?? null];
    let extra = '';
    if (opts.version !== undefined) { params.push(opts.version); extra = ` AND version = $${params.length}`; }
    const r = await client.query(
      `UPDATE school_exams SET status = $3, status_at = NOW(), status_by = $4, status_comment = $5,
              approved_version = ${opts.approve ? 'version' : 'NULL'}
        WHERE id = $1 AND status = ANY($2::text[])${extra} RETURNING version`, params);
    if (!r.rows[0]) return false;
    await client.query(
      `INSERT INTO school_exam_events (exam_id, actor_id, action, comment, version) VALUES ($1, $2, $3, $4, $5)`,
      [examId, actor, action, opts.comment ?? null, r.rows[0].version]);
    return true;
  });
}

const versionSchema = z.object({ version: z.number({ error: 'Versão da prova ausente. Recarregue a página.' }).int() });
const CHANGED = 'A prova mudou depois que você abriu. Recarregue a página.';

/** Prova original da unidade do usuário (o fluxo não vale para versões adaptadas). */
async function loadForFlow(user: User, id: unknown) {
  const exam = await loadExam(user, id);
  if (exam.is_adapted) throw new HttpError(400, 'A versão adaptada segue a aprovação da prova original.');
  if (!user.schoolId || user.schoolId !== exam.school_id) throw new HttpError(403, 'Entre como alguém da unidade para usar a aprovação.');
  return exam;
}

// POST /:id/enviar — manda para a coordenação aprovar.
router.post('/:id/enviar', route(async (req, res) => {
  const user = req.user!;
  const v = parse(versionSchema.extend({ comment: z.string().trim().max(1000, 'A mensagem aceita no máximo 1000 caracteres.').optional() }), req.body);
  const exam = await loadForFlow(user, req.params.id);
  if (exam.status === 'pending') throw new HttpError(400, 'A prova já está aguardando aprovação.');
  if (exam.status === 'approved') throw new HttpError(400, 'A prova já foi aprovada.');
  const qs = (exam.questions ?? []) as { prompt?: string }[];
  if (!qs.length) throw new HttpError(400, 'Adicione questões antes de enviar para aprovação.');
  const sem = qs.findIndex((q) => !q.prompt?.trim());
  if (sem >= 0) throw new HttpError(400, `A questão ${sem + 1} está sem enunciado.`);
  if (!(await transition(exam.id, ['draft', 'returned'], 'pending', user.id, 'submitted', { version: v.version, comment: v.comment || null }))) {
    throw new HttpError(409, CHANGED);
  }
  res.json({ status: 'pending' });
}));

// POST /:id/cancelar-envio — volta para rascunho (para editar).
router.post('/:id/cancelar-envio', route(async (req, res) => {
  const user = req.user!;
  const exam = await loadForFlow(user, req.params.id);
  if (exam.creator_id !== user.id && !isApprover(user, exam.school_id)) throw new HttpError(403, 'Só quem criou a prova, a coordenação ou a direção podem cancelar o envio.');
  if (exam.status !== 'pending') throw new HttpError(400, 'A prova não está aguardando aprovação.');
  if (!(await transition(exam.id, ['pending'], 'draft', user.id, 'cancelled'))) throw new HttpError(409, CHANGED);
  res.json({ status: 'draft' });
}));

// POST /:id/aprovar — coordenação ou direção (nunca quem criou a prova).
router.post('/:id/aprovar', route(async (req, res) => {
  const user = req.user!;
  const v = parse(versionSchema, req.body);
  const exam = await loadForFlow(user, req.params.id);
  if (!isApprover(user, exam.school_id)) throw new HttpError(403, 'Só a coordenação ou a direção aprova provas.');
  if (exam.creator_id === user.id) throw new HttpError(403, 'Quem criou a prova não pode aprová-la. Peça para outra pessoa da coordenação ou da direção.');
  if (exam.status !== 'pending') throw new HttpError(400, 'Só dá para aprovar uma prova enviada para aprovação.');
  if (!(await transition(exam.id, ['pending'], 'approved', user.id, 'approved', { version: v.version, approve: true }))) throw new HttpError(409, CHANGED);
  res.json({ status: 'approved' });
}));

// POST /:id/devolver — com comentário obrigatório.
router.post('/:id/devolver', route(async (req, res) => {
  const user = req.user!;
  const v = parse(z.object({
    comment: z.string({ error: 'Escreva o que precisa mudar.' }).trim().min(3, 'Escreva o que precisa mudar.').max(2000, 'O comentário aceita no máximo 2000 caracteres.'),
  }), req.body);
  const exam = await loadForFlow(user, req.params.id);
  if (!isApprover(user, exam.school_id)) throw new HttpError(403, 'Só a coordenação ou a direção devolve provas.');
  if (exam.creator_id === user.id) throw new HttpError(403, 'Quem criou a prova não pode devolvê-la. Use "Cancelar envio".');
  if (exam.status !== 'pending') throw new HttpError(400, 'Só dá para devolver uma prova enviada para aprovação.');
  if (!(await transition(exam.id, ['pending'], 'returned', user.id, 'returned', { comment: v.comment }))) throw new HttpError(409, CHANGED);
  res.json({ status: 'returned' });
}));

// POST /:id/reabrir — prova aprovada volta para rascunho (precisa de nova aprovação).
router.post('/:id/reabrir', route(async (req, res) => {
  const user = req.user!;
  const exam = await loadForFlow(user, req.params.id);
  if (exam.creator_id !== user.id && !isApprover(user, exam.school_id)) throw new HttpError(403, 'Só quem criou a prova, a coordenação ou a direção podem reabri-la.');
  if (exam.status !== 'approved') throw new HttpError(400, 'Só uma prova aprovada pode ser reaberta.');
  if (!(await transition(exam.id, ['approved'], 'draft', user.id, 'reopened'))) throw new HttpError(409, CHANGED);
  res.json({ status: 'draft' });
}));

// ── GET /:id/pacote — pacote da turma ────────────────────────
// Uma prova por aluno ativo da turma (ordem alfabética), com o nome no
// cabeçalho; quem tem versão adaptada revisada recebe a adaptada. No fim, os
// gabaritos (o da original e o de cada versão adaptada usada).
router.get('/:id/pacote', route(async (req, res) => {
  res.setHeader('Cache-Control', 'private, no-store');
  const user = req.user!;
  const exam = await loadExam(user, req.params.id);
  if (exam.is_adapted) throw new HttpError(400, 'O pacote sai da prova original.');
  if (!exam.class_id) throw new HttpError(400, 'Escolha a turma no cabeçalho da prova para gerar o pacote.');
  if (exam.print_block) throw new HttpError(409, exam.print_block);
  if (!(exam.questions ?? []).length) throw new HttpError(400, 'A prova ainda não tem questões.');
  const st = await query(
    `SELECT u.id, u.name, (p.student_id IS NOT NULL) AS has_pei
       FROM class_students cs
       JOIN users u ON u.id = cs.student_id AND u.role = 'aluno' AND u.deleted_at IS NULL
       LEFT JOIN student_peis p ON p.student_id = u.id
      WHERE cs.class_id = $1 AND cs.active = true
      ORDER BY u.name`, [exam.class_id]);
  if (!st.rows.length) throw new HttpError(400, 'A turma da prova não tem alunos ativos.');
  // Versões adaptadas desta prova (quem vê a original vê as adaptadas dela).
  const ad = await query(`${SELECT} WHERE e.base_exam_id = $1`, [exam.id]);
  const byStudent = new Map<string, Record<string, any>>(ad.rows.map((a) => [a.adapted_for_student_id, a]));
  const students = st.rows.map((s) => {
    const a = byStudent.get(s.id);
    if (a && a.review_ok) return { id: s.id, name: s.name, adapted_id: a.id, warning: null };
    return {
      id: s.id, name: s.name, adapted_id: null,
      warning: a ? 'tem versão adaptada ainda não revisada — recebe a prova comum'
        : s.has_pei ? 'tem PEI, mas não tem versão adaptada — recebe a prova comum' : null,
    };
  });
  const used = new Set(students.map((s) => s.adapted_id).filter(Boolean));
  res.json({
    exam,
    students,
    adapted: ad.rows.filter((a) => used.has(a.id)).map((a) => ({ ...a, print_block: null, can_delete: false, can_approve: false, can_flow: false, can_manage: false })),
  });
}));

// ── GET /:id ─────────────────────────────────────────────────
router.get('/:id', route(async (req, res) => {
  res.setHeader('Cache-Control', 'private, no-store');
  const exam = await loadExam(req.user!, req.params.id);
  const ev = await query(
    `SELECT ev.action, ev.comment, ev.version, ev.created_at, u.name AS actor_name
       FROM school_exam_events ev LEFT JOIN users u ON u.id = ev.actor_id
      WHERE ev.exam_id = $1 ORDER BY ev.created_at DESC LIMIT 30`, [exam.id]);
  res.json({ ...exam, events: ev.rows });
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
    const cur = await client.query(`SELECT e.school_id, e.version, e.subject_id, e.class_id, e.status, (e.adaptation IS NOT NULL) AS has_adaptation,
              (SELECT b.status FROM school_exams b WHERE b.id = e.base_exam_id) AS base_status
         FROM school_exams e WHERE e.id = $1 AND ${examScope(user, params)} FOR UPDATE`, params);
    const exam = cur.rows[0];
    if (!exam) throw new HttpError(404, 'Prova não encontrada.');
    if (exam.version !== v.version) throw new HttpError(409, 'Esta prova foi alterada em outra tela. Recarregue a página para ver a versão atual.');
    if (exam.status === 'pending') throw new HttpError(423, 'Esta prova está aguardando a aprovação da coordenação e não pode ser editada. Cancele o envio para editar.');
    if (exam.status === 'approved') throw new HttpError(423, 'Esta prova já foi aprovada. Clique em "Reabrir para edição" para alterá-la; ela precisará de nova aprovação.');
    if (LOCKED_BASE(exam.base_status)) throw new HttpError(423, ADAPT_LOCKED);
    await checkHeader(user, exam.school_id, v, exam);
    const r = await client.query(
      `UPDATE school_exams SET title = $2, subject_id = $3, grade_level_id = $4, class_id = $5, exam_date = $6,
              instructions = $7, questions = $8::jsonb, version = version + 1, updated_by = $9,
              adaptation = CASE WHEN $10::jsonb IS NULL OR adaptation IS NULL THEN adaptation
                                ELSE jsonb_set(adaptation, '{report,roteiro}', $10::jsonb, true) END
        WHERE id = $1 RETURNING version, updated_at`,
      [req.params.id, v.title, v.subject_id, v.grade_level_id, v.class_id, v.exam_date, v.instructions, JSON.stringify(questions), user.id,
        v.roteiro && exam.has_adaptation ? JSON.stringify(v.roteiro.filter(Boolean)) : null]);
    return r.rows[0];
  });
  res.json(saved);
}));

// ── POST /:id/duplicar ───────────────────────────────────────
router.post('/:id/duplicar', route(async (req, res) => {
  const user = req.user!;
  const exam = await loadExam(user, req.params.id);
  if (!user.schoolId || user.schoolId !== exam.school_id) throw new HttpError(403, 'Só dá para duplicar provas da sua unidade.');
  // A cópia sairia sem a trava de revisão e com o conteúdo feito para um aluno.
  if (exam.is_adapted) throw new HttpError(400, 'Versões adaptadas não podem ser duplicadas. Duplique a prova original e gere a versão adaptada a partir dela.');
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
