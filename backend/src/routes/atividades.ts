import { Router } from 'express';
import { PoolClient } from 'pg';
import { query, withTransaction } from '../config/database';
import { authenticate, authorize, AuthRequest } from '../middleware/auth';
import { syncGradesForActivity } from '../utils/gradebook';
import { currentClassesSql, familyClassIds, teachesNow, teachesRowSql } from '../utils/access';
import { generateQuestions, GenerationError } from '../utils/questionGenerator';

const router = Router();

/** Data e hora no horário de Brasília (ex.: "10/03/2026 às 08:00"). */
function fmtDateTimeBR(d: string | Date): string {
  const dt = new Date(d);
  const date = dt.toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' });
  const time = dt.toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' });
  return `${date} às ${time}`;
}
router.use(authenticate);

const ACTIVITY_TYPES = ['atividade', 'prova', 'simulado', 'tarefa', 'leitura'];
const DIFFICULTIES = ['facil', 'medio', 'dificil'];
/** Tipos de questão que já podem ser guardados e corrigidos de verdade. */
const SUPPORTED_QUESTION_TYPES = ['multipla_escolha', 'verdadeiro_falso'];
const MAX_ALTERNATIVES = 10;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Erro com status HTTP, lançado dentro de transações para virar resposta. */
class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

// ── Helper: award coins ───────────────────────────────────────
async function awardCoins(db: PoolClient, userId: string, amount: number, reason: string, refId?: string, description?: string) {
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
    [userId, amount, reason, refId || null, description || null]
  );
}

/** Aluno está (ativo) na turma da atividade? */
async function studentInActivityClass(studentId: string, classId: string | null): Promise<boolean> {
  if (!classId) return false;
  const r = await query(
    `SELECT 1 FROM (${currentClassesSql('$2')}) x WHERE x.class_id = $1`,
    [classId, studentId]
  );
  return r.rows.length > 0;
}

// ── GET /api/atividades ──────────────────────────────────────
router.get('/', async (req: AuthRequest, res) => {
  try {
    const { role, id: userId, schoolId } = req.user!;
    const { class_id, subject_id, bimester, published } = req.query;

    // Professor mexe nas disciplinas que leciona hoje; nas que deixou, só consulta o que criou
    const canEdit = role === 'professor' ? `(a.class_id IS NULL OR ${teachesRowSql('a', '$1')})`
      : String(role === 'admin' || role === 'super_admin');
    let sql = `
      SELECT a.id, a.title, a.activity_type, a.bimester, a.published, a.class_id, a.subject_id,
             a.time_limit_minutes, a.available_from, a.available_until,
             a.max_score, a.created_at, ${canEdit} AS can_edit,
             sub.name AS subject_name, sub.color AS subject_color,
             c.full_name AS class_name,
             u.name AS creator_name,
             COUNT(aq.id) AS question_count
      FROM activities a
      JOIN subjects sub ON sub.id = a.subject_id
      LEFT JOIN classes c ON c.id = a.class_id
      JOIN users u ON u.id = a.creator_id
      LEFT JOIN activity_questions aq ON aq.activity_id = a.id
      WHERE a.school_id = $1`;
    const params: unknown[] = [role === 'super_admin' ? null : schoolId];
    // Admin geral: toda a rede (ou uma unidade, com ?school_id=)
    if (role === 'super_admin') {
      const sid = req.query.school_id;
      if (typeof sid === 'string' && /^[0-9a-f-]{36}$/i.test(sid)) params[0] = sid;
      else sql = sql.replace('WHERE a.school_id = $1', 'WHERE ($1::uuid IS NULL)');
    }

    if (role === 'professor') {
      // Expedições de turma desativada saem da lista do professor
      sql = sql.replace('WHERE a.school_id = $1', `WHERE (a.creator_id = $1 OR ${teachesRowSql('a', '$1')}) AND (a.class_id IS NULL OR c.active = true)`);
      params[0] = userId;
    }
    if (role === 'aluno') {
      sql = sql.replace('WHERE a.school_id = $1', `
        WHERE a.class_id IN (${currentClassesSql('$1')})
        AND a.published = true AND (a.available_from IS NULL OR a.available_from <= NOW())`);
      params[0] = userId;
    }
    // Responsável: só as expedições publicadas das turmas dos filhos
    if (role === 'pais') {
      sql = sql.replace('WHERE a.school_id = $1', 'WHERE a.class_id = ANY($1::uuid[]) AND a.published = true AND (a.available_from IS NULL OR a.available_from <= NOW())');
      params[0] = await familyClassIds(req.user!);
    }

    if (class_id) { params.push(class_id); sql += ` AND a.class_id = $${params.length}`; }
    if (subject_id) { params.push(subject_id); sql += ` AND a.subject_id = $${params.length}`; }
    if (bimester) { params.push(bimester); sql += ` AND a.bimester = $${params.length}`; }
    if (published !== undefined) { params.push(published === 'true'); sql += ` AND a.published = $${params.length}`; }

    sql += ' GROUP BY a.id, sub.name, sub.color, c.full_name, u.name ORDER BY a.created_at DESC';

    const result = await query(sql, params);
    res.json(result.rows);
  } catch (err) {
    console.error('GET /atividades:', err);
    res.status(500).json({ message: 'Erro ao listar atividades.' });
  }
});

// ── GET /api/atividades/:id ──────────────────────────────────
router.get('/:id', async (req: AuthRequest, res) => {
  try {
    const id = String(req.params.id);
    const { role, id: userId, schoolId } = req.user!;
    const isStudent = role === 'aluno';
    // Aluno e responsável nunca recebem o gabarito
    const isFamily = role === 'aluno' || role === 'pais';
    if (!UUID_RE.test(id)) { res.status(404).json({ message: 'Atividade não encontrada.' }); return; }

    const ativ = await query(
      `SELECT a.*, sub.name AS subject_name, sub.color AS subject_color,
              c.full_name AS class_name, u.name AS creator_name
       FROM activities a
       JOIN subjects sub ON sub.id = a.subject_id
       LEFT JOIN classes c ON c.id = a.class_id
       JOIN users u ON u.id = a.creator_id
       WHERE a.id = $1`,
      [id]
    );

    if (!ativ.rows.length) { res.status(404).json({ message: 'Atividade não encontrada.' }); return; }

    // Equipe só vê expedições da própria unidade
    if (!isFamily && role !== 'super_admin' && ativ.rows[0].school_id !== schoolId) {
      res.status(404).json({ message: 'Atividade não encontrada.' });
      return;
    }

    // Professor só vê (e só recebe o gabarito de) expedições que criou
    // ou das turmas/disciplinas em que leciona
    if (role === 'professor') {
      const a = ativ.rows[0];
      const allowed = a.creator_id === userId || (a.class_id && (await query(
        `SELECT 1 FROM class_subjects WHERE class_id = $1 AND subject_id = $2 AND teacher_id = $3`,
        [a.class_id, a.subject_id, userId]
      )).rows.length > 0);
      if (!allowed) {
        res.status(404).json({ message: 'Atividade não encontrada.' });
        return;
      }
    }

    // Aluno só vê expedições publicadas da própria turma
    if (isStudent) {
      const a = ativ.rows[0];
      if (!a.published || !(await studentInActivityClass(userId, a.class_id))) {
        res.status(404).json({ message: 'Atividade não encontrada.' });
        return;
      }
    }
    // Responsável só vê expedições publicadas das turmas dos filhos
    if (role === 'pais') {
      const a = ativ.rows[0];
      if (!a.published || !a.class_id || !(await familyClassIds(req.user!)).includes(a.class_id)) {
        res.status(404).json({ message: 'Atividade não encontrada.' });
        return;
      }
    }

    // Aluno e responsável: antes da data de início a expedição não abre
    if (isFamily && ativ.rows[0].available_from && new Date(ativ.rows[0].available_from) > new Date()) {
      res.status(403).json({ message: `Esta expedição abre em ${fmtDateTimeBR(ativ.rows[0].available_from)}.` });
      return;
    }

    // Aluno: resultado anterior (e, com tempo limite, quando começou)
    let studentResult: { status: string; final_score: number | null; finished_at: string | null; started_at: string | null } | null = null;
    if (isStudent) {
      const sr = await query(
        `SELECT status, final_score, finished_at, started_at FROM activity_results
         WHERE activity_id = $1 AND student_id = $2`,
        [id, userId]
      );
      if (sr.rows.length) studentResult = sr.rows[0];
    }
    const limitMin = Number(ativ.rows[0].time_limit_minutes) || 0;
    // Com tempo limite, as questões só saem depois de "Iniciar" (o servidor marca a hora)
    const hideQuestions = isStudent && limitMin > 0 && !studentResult;
    const timeLeft = isStudent && limitMin > 0 && studentResult?.status === 'in_progress' && studentResult.started_at
      ? Math.max(0, Math.round(limitMin * 60 - (Date.now() - new Date(studentResult.started_at).getTime()) / 1000))
      : null;

    // Para o aluno, o gabarito (is_correct e partial_score) nunca sai do servidor
    const questions = await query(
      `SELECT q.id, q.question_type, q.difficulty, q.bloom_level, q.command, q.context,
              q.media_urls, q.tri_difficulty, q.tri_discrimination, q.tri_guessing,
              (SELECT b.code FROM bncc_skills b WHERE b.id = q.bncc_skill_id) AS bncc_code,
              aq.order_index, aq.score,
              COALESCE(
                json_agg(
                  json_build_object(
                    'id', qa.id, 'label', qa.label, 'text', qa.text,
                    'is_correct', CASE WHEN $2 THEN NULL ELSE qa.is_correct END,
                    'partial_score', CASE WHEN $2 THEN NULL ELSE qa.partial_score END,
                    'order_index', qa.order_index
                  ) ORDER BY qa.order_index
                ) FILTER (WHERE qa.id IS NOT NULL), '[]'
              ) AS alternatives
       FROM activity_questions aq
       JOIN questions q ON q.id = aq.question_id
       LEFT JOIN question_alternatives qa ON qa.question_id = q.id
       WHERE aq.activity_id = $1
       GROUP BY q.id, aq.order_index, aq.score
       ORDER BY aq.order_index`,
      [id, isFamily]
    );

    // Para a equipe: quantos alunos já responderam (com respostas, as questões ficam travadas)
    let resultsCount: number | undefined;
    if (!isFamily) {
      const rc = await query(`SELECT COUNT(*)::int AS n FROM activity_results WHERE activity_id = $1 AND status IN ('completed', 'late')`, [id]);
      resultsCount = rc.rows[0].n;
    }

    res.json({
      ...ativ.rows[0],
      questions: hideQuestions ? [] : questions.rows,
      question_count: questions.rows.length,
      needs_start: hideQuestions,
      time_left_seconds: timeLeft,
      studentResult,
      results_count: resultsCount,
    });
  } catch (err) {
    console.error('GET /atividades/:id:', err);
    res.status(500).json({ message: 'Erro ao buscar atividade.' });
  }
});

// ── Entrada de criação/edição ────────────────────────────────
interface IncomingAlternative { text?: string; is_correct?: boolean; partial_score?: number }
interface IncomingQuestion {
  question_type?: string; type?: string;
  difficulty?: string; bloom_level?: string; bloom?: string;
  context?: string | null; command?: string; score?: number;
  bncc_code?: string | null;
  alternatives?: IncomingAlternative[];
}
interface CleanQuestion {
  type: string; command: string; context: string | null; difficulty: string;
  bloom: string | null; bncc: string | null; score: number;
  alternatives: { label: string; text: string; is_correct: boolean; partial_score: number; order_index: number }[];
}
interface CleanActivity {
  title: string; activityType: string; classId: string; subjectId: string;
  bimester: number | null; coins: number; timeLimit: number | null;
  availableFrom: string | null; availableUntil: string | null;
  instructions: string | null; useTri: boolean; published: boolean; maxScore: number | null;
}

/** Data e hora enviadas pela tela (ISO). Vazio → null. */
function parseDateTime(raw: unknown, label: string): string | null {
  if (raw === undefined || raw === null || raw === '') return null;
  const d = new Date(String(raw));
  const year = d.getUTCFullYear();
  if (Number.isNaN(d.getTime()) || year < 2000 || year > 2100) throw new HttpError(400, `${label}: data inválida. Confira o ano.`);
  return d.toISOString();
}

/**
 * Prazo que já passou deixaria toda entrega atrasada (e sem moedas). Só confere quando muda:
 * uma expedição antiga continua editável com o prazo dela. A tela trabalha sem os segundos.
 */
function checkDeadline(until: string | null, current?: Date | string | null): void {
  if (!until || new Date(until).getTime() > Date.now()) return;
  const minute = (d: Date | string) => Math.floor(new Date(d).getTime() / 60_000);
  if (current && minute(current) === minute(until)) return;
  throw new HttpError(400, `O prazo (${fmtDateTimeBR(until)}) já passou. Escolha uma data futura ou deixe em branco.`);
}

/** Valida os dados gerais da expedição. Lança HttpError(400) se algo estiver errado. */
function parseActivity(body: Record<string, unknown>): CleanActivity {
  const {
    title, activity_type, subject_id, class_id, bimester,
    time_limit_minutes, available_from, available_until,
    max_score, instructions, use_tri, published, coins_reward,
  } = body as Record<string, any>;

  const cleanTitle = typeof title === 'string' ? title.trim() : '';
  if (!cleanTitle) throw new HttpError(400, 'Informe o título da expedição.');
  if (cleanTitle.length > 255) throw new HttpError(400, 'O título pode ter no máximo 255 caracteres.');
  if (!ACTIVITY_TYPES.includes(activity_type)) throw new HttpError(400, 'Tipo de atividade inválido.');
  if (!class_id || !subject_id) throw new HttpError(400, 'Escolha a turma e a disciplina.');
  if (!UUID_RE.test(String(class_id)) || !UUID_RE.test(String(subject_id))) {
    throw new HttpError(400, 'Turma ou disciplina inválida.');
  }
  const bim = bimester === undefined || bimester === null || bimester === '' ? null : Number(bimester);
  if (bim !== null && !(Number.isInteger(bim) && bim >= 1 && bim <= 4)) {
    throw new HttpError(400, 'Bimestre inválido (use 1 a 4).');
  }
  const coins = coins_reward === undefined || coins_reward === null || coins_reward === '' ? 0 : Number(coins_reward);
  if (!Number.isInteger(coins) || coins < 0 || coins > 1000) {
    throw new HttpError(400, 'A recompensa em moedas deve ser um número inteiro entre 0 e 1000.');
  }
  const timeLimit = time_limit_minutes ? Number(time_limit_minutes) : null;
  if (timeLimit !== null && !(Number.isInteger(timeLimit) && timeLimit > 0)) {
    throw new HttpError(400, 'O tempo limite deve ser um número inteiro de minutos.');
  }
  return {
    title: cleanTitle,
    activityType: activity_type,
    classId: String(class_id),
    subjectId: String(subject_id),
    bimester: bim,
    coins,
    timeLimit,
    availableFrom: parseDateTime(available_from, 'Início'),
    availableUntil: parseDateTime(available_until, 'Prazo'),
    instructions: typeof instructions === 'string' && instructions.trim() ? instructions : null,
    useTri: use_tri ?? true,
    published: published ?? false,
    maxScore: Number(max_score) > 0 ? Number(max_score) : null,
  };
}

/** Valida a lista de questões. Lança HttpError(400) na primeira com problema. */
function parseQuestions(questionList: unknown): CleanQuestion[] {
  if (!Array.isArray(questionList) || !questionList.length) {
    throw new HttpError(400, 'Adicione pelo menos uma questão.');
  }
  return (questionList as IncomingQuestion[]).map((q, i) => {
    const n = i + 1;
    const qType = q.question_type ?? q.type ?? '';
    if (!SUPPORTED_QUESTION_TYPES.includes(qType)) {
      throw new HttpError(400, `Questão ${n}: por enquanto só dá para publicar questões de Múltipla Escolha e Verdadeiro/Falso.`);
    }
    const command = typeof q.command === 'string' ? q.command.trim() : '';
    if (!command) throw new HttpError(400, `Questão ${n}: escreva o enunciado.`);
    const score = Number(q.score ?? 1);
    if (!(score > 0)) throw new HttpError(400, `Questão ${n}: a pontuação deve ser maior que zero.`);
    const alts = Array.isArray(q.alternatives) ? q.alternatives : [];
    if (alts.length < 2) throw new HttpError(400, `Questão ${n}: precisa de pelo menos 2 alternativas.`);
    if (alts.length > MAX_ALTERNATIVES) throw new HttpError(400, `Questão ${n}: no máximo ${MAX_ALTERNATIVES} alternativas.`);
    if (alts.some((a) => !String(a.text ?? '').trim())) throw new HttpError(400, `Questão ${n}: preencha o texto de todas as alternativas.`);
    if (!alts.some((a) => a.is_correct)) throw new HttpError(400, `Questão ${n}: marque a alternativa correta.`);
    return {
      type: qType,
      command,
      context: typeof q.context === 'string' && q.context.trim() ? q.context.trim() : null,
      difficulty: DIFFICULTIES.includes(q.difficulty ?? '') ? q.difficulty! : 'medio',
      bloom: q.bloom_level ?? q.bloom ?? null,
      // Código BNCC (ex.: EF04MA08) — vinculado à habilidade cadastrada, se existir
      bncc: typeof q.bncc_code === 'string' && /^[A-Z0-9]{6,12}$/.test(q.bncc_code.trim().toUpperCase())
        ? q.bncc_code.trim().toUpperCase() : null,
      score,
      alternatives: alts.map((a, j) => ({
        label: qType === 'verdadeiro_falso' ? (j === 0 ? 'V' : 'F') : String.fromCharCode(65 + j),
        text: String(a.text).trim(),
        is_correct: !!a.is_correct,
        partial_score: a.is_correct ? 1 : Math.min(1, Math.max(0, Number(a.partial_score) || 0)),
        order_index: j,
      })),
    };
  });
}

/** Confere turma, disciplina e professor. Devolve a unidade da turma. */
async function checkClassSubject(
  user: { role: string; schoolId?: string | null; id: string }, classId: string, subjectId: string,
): Promise<string> {
  const turma = await query(`SELECT school_id FROM classes WHERE id = $1 AND active = true`, [classId]);
  if (!turma.rows.length) throw new HttpError(404, 'Turma não encontrada.');
  const classSchoolId = turma.rows[0].school_id as string;
  if (user.role !== 'super_admin' && classSchoolId !== user.schoolId) {
    throw new HttpError(403, 'Você não tem acesso a esta turma.');
  }
  const link = await query(
    `SELECT csub.teacher_id FROM class_subjects csub
     JOIN subjects s ON s.id = csub.subject_id AND s.active = true
     WHERE csub.class_id = $1 AND csub.subject_id = $2`,
    [classId, subjectId]
  );
  if (!link.rows.length) throw new HttpError(400, 'Esta disciplina não faz parte da turma.');
  if (user.role === 'professor' && !link.rows.some((r) => r.teacher_id === user.id)) {
    throw new HttpError(403, 'Você não leciona esta disciplina nesta turma.');
  }
  return classSchoolId;
}

/** Grava as questões (com alternativas) e as liga à expedição, na ordem recebida. */
async function insertQuestions(
  db: PoolClient, activityId: string, schoolId: string, creatorId: string, subjectId: string, questions: CleanQuestion[],
) {
  for (let i = 0; i < questions.length; i++) {
    const q = questions[i];
    const qResult = await db.query(
      `INSERT INTO questions (school_id, creator_id, subject_id, question_type, difficulty,
        bloom_level, context, command, bncc_skill_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,
               (SELECT id FROM bncc_skills WHERE UPPER(code) = $9 ORDER BY created_at LIMIT 1))
       RETURNING id`,
      [schoolId, creatorId, subjectId, q.type, q.difficulty, q.bloom, q.context, q.command, q.bncc]
    );
    const questionId = qResult.rows[0].id;
    for (const alt of q.alternatives) {
      await db.query(
        `INSERT INTO question_alternatives (question_id, label, text, is_correct, partial_score, order_index)
         VALUES ($1,$2,$3,$4,$5,$6)`,
        [questionId, alt.label, alt.text, alt.is_correct, alt.partial_score, alt.order_index]
      );
    }
    await db.query(
      `INSERT INTO activity_questions (activity_id, question_id, order_index, score)
       VALUES ($1,$2,$3,$4)`,
      [activityId, questionId, i, q.score]
    );
  }
}

/**
 * As questões recebidas são as mesmas já gravadas (ordem, tipo, textos, gabarito e pontos)?
 * Se sim, só atualiza a classificação (dificuldade, Bloom e BNCC), que não muda nada para
 * o aluno, e devolve true. Se não, não altera nada e devolve false.
 */
async function keepSameQuestions(db: PoolClient, activityId: string, incoming: CleanQuestion[]): Promise<boolean> {
  const r = await db.query(
    `SELECT q.id, q.question_type AS type, q.command, q.context, aq.score::float8 AS score,
            COALESCE((SELECT json_agg(json_build_array(qa.text, qa.is_correct, COALESCE(qa.partial_score, 0)::float8) ORDER BY qa.order_index)
                      FROM question_alternatives qa WHERE qa.question_id = q.id), '[]') AS alts
     FROM activity_questions aq JOIN questions q ON q.id = aq.question_id
     WHERE aq.activity_id = $1 ORDER BY aq.order_index`,
    [activityId]
  );
  const same = r.rows.length === incoming.length && incoming.every((q, i) => {
    const old = r.rows[i];
    return JSON.stringify([old.type, old.command, old.context ?? null, Number(old.score), old.alts])
      === JSON.stringify([q.type, q.command, q.context, q.score, q.alternatives.map((x) => [x.text, x.is_correct, x.partial_score])]);
  });
  if (!same) return false;
  for (let i = 0; i < incoming.length; i++) {
    const q = incoming[i];
    await db.query(
      `UPDATE questions SET difficulty = $2, bloom_level = $3,
              bncc_skill_id = (SELECT id FROM bncc_skills WHERE UPPER(code) = $4 ORDER BY created_at LIMIT 1)
       WHERE id = $1`,
      [r.rows[i].id, q.difficulty, q.bloom, q.bncc]
    );
  }
  return true;
}

/** Quem pode alterar/excluir: professor que leciona a disciplina hoje, admin da unidade ou super_admin. */
async function loadEditableActivity(id: string, user: { role: string; schoolId?: string | null; id: string }, verb: string) {
  if (!UUID_RE.test(id)) throw new HttpError(404, 'Atividade não encontrada.');
  const found = await query(
    `SELECT a.id, a.creator_id, a.school_id, a.class_id, a.subject_id, a.max_score, a.available_until,
            (SELECT COUNT(*) FROM activity_results r WHERE r.activity_id = a.id AND r.status IN ('completed', 'late'))::int AS results
     FROM activities a WHERE a.id = $1`,
    [id]
  );
  const act = found.rows[0];
  if (!act) throw new HttpError(404, 'Atividade não encontrada.');
  if (user.role === 'professor'
    && !(act.class_id ? await teachesNow(user.id, act.class_id, act.subject_id) : act.creator_id === user.id)) {
    throw new HttpError(403, `Você só pode ${verb} expedições das disciplinas que leciona.`);
  }
  if (user.role === 'admin' && act.school_id !== user.schoolId) {
    throw new HttpError(403, 'Esta expedição é de outra unidade.');
  }
  return act as {
    id: string; creator_id: string; school_id: string; class_id: string | null;
    subject_id: string; max_score: number; available_until: Date | null; results: number;
  };
}

// ── POST /api/atividades ─────────────────────────────────────
router.post('/', authorize('professor', 'admin', 'pedagogico', 'super_admin'), async (req: AuthRequest, res) => {
  try {
    const user = req.user!;
    const act = parseActivity(req.body);
    checkDeadline(act.availableUntil);
    const cleanQuestions = parseQuestions(req.body.questions);
    const classSchoolId = await checkClassSubject(user, act.classId, act.subjectId);

    const totalScore = cleanQuestions.reduce((s, q) => s + q.score, 0);
    const maxScore = act.maxScore ?? totalScore;

    // ── Gravação: tudo ou nada ──
    const activityId = await withTransaction(async (db) => {
      const actResult = await db.query(
        `INSERT INTO activities (school_id, class_id, subject_id, creator_id, title, description,
          activity_type, bimester, max_score, coins_reward, time_limit_minutes, available_from, available_until,
          use_tri, published)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) RETURNING id`,
        [classSchoolId, act.classId, act.subjectId, user.id, act.title, act.instructions,
         act.activityType, act.bimester, maxScore, act.coins, act.timeLimit,
         act.availableFrom, act.availableUntil, act.useTri, act.published]
      );
      const newId = actResult.rows[0].id as string;
      await insertQuestions(db, newId, classSchoolId, user.id, act.subjectId, cleanQuestions);
      return newId;
    });

    res.status(201).json({ id: activityId, message: 'Atividade criada com sucesso.' });
  } catch (err) {
    if (err instanceof HttpError) { res.status(err.status).json({ message: err.message }); return; }
    console.error('POST /atividades:', err);
    res.status(500).json({ message: 'Erro ao criar atividade.' });
  }
});

// ── POST /api/atividades/gerar-questoes ──────────────────────
// Gera questões com IA para a turma + disciplina escolhidas. Não grava nada:
// o professor revisa e adiciona as que quiser à expedição.
const AI_LIMIT_PER_HOUR = 30;
const SEGMENT_LABEL: Record<string, string> = {
  infantil: 'Educação Infantil', fundamental_i: 'Ensino Fundamental I', fundamental_ii: 'Ensino Fundamental II', medio: 'Ensino Médio',
};
const aiUsage = new Map<string, number[]>(); // userId → horários das gerações (memória)

router.post('/gerar-questoes', authorize('professor', 'admin', 'pedagogico', 'super_admin'), async (req: AuthRequest, res) => {
  try {
    const user = req.user!;
    const topic = typeof req.body.topic === 'string' ? req.body.topic.trim() : '';
    if (topic.length < 3) throw new HttpError(400, 'Descreva o tema (pelo menos 3 letras).');
    if (topic.length > 500) throw new HttpError(400, 'O tema pode ter no máximo 500 caracteres.');
    const quantity = Number(req.body.quantity ?? 5);
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 10) throw new HttpError(400, 'Escolha de 1 a 10 questões.');
    const classId = String(req.body.class_id ?? ''), subjectId = String(req.body.subject_id ?? '');
    if (!UUID_RE.test(classId) || !UUID_RE.test(subjectId)) throw new HttpError(400, 'Escolha a turma e a disciplina antes de gerar.');
    await checkClassSubject(user, classId, subjectId);

    // Limite por pessoa, para controlar o custo
    const now = Date.now();
    const recent = (aiUsage.get(user.id) ?? []).filter((t) => now - t < 3600_000);
    if (recent.length >= AI_LIMIT_PER_HOUR) {
      throw new HttpError(429, `Você já gerou ${AI_LIMIT_PER_HOUR} vezes na última hora. Tente de novo mais tarde.`);
    }

    const info = await query(
      `SELECT s.name AS subject_name, gl.name AS grade_name, gl.segment
       FROM classes c
       JOIN grade_levels gl ON gl.id = c.grade_level_id
       JOIN subjects s ON s.id = $2
       WHERE c.id = $1`,
      [classId, subjectId]
    );
    const row = info.rows[0];
    if (!row) throw new HttpError(404, 'Turma não encontrada.');

    // Habilidades BNCC cadastradas para o ano (e, se der, a área) — vão como referência
    const hints = await query(
      `SELECT code, description FROM bncc_skills
       WHERE grade_level ILIKE $1
         AND (LOWER(subject_area) = LOWER($2) OR LOWER(component) = LOWER($2))
       ORDER BY code LIMIT 60`,
      [row.grade_name, row.subject_name]
    ).catch(() => ({ rows: [] as { code: string; description: string }[] }));

    recent.push(now);
    aiUsage.set(user.id, recent);

    const questions = await generateQuestions({
      topic, quantity,
      subjectName: row.subject_name,
      gradeName: row.grade_name,
      segment: SEGMENT_LABEL[row.segment as string] ?? null,
      bnccHints: hints.rows,
    });
    res.json({ questions });
  } catch (err) {
    if (err instanceof HttpError || err instanceof GenerationError) {
      res.status(err.status).json({ message: err.message }); return;
    }
    console.error('POST /atividades/gerar-questoes:', err);
    res.status(500).json({ message: 'Erro ao gerar questões.' });
  }
});

// ── PUT /api/atividades/:id ──────────────────────────────────
// Sem respostas de alunos: altera tudo, inclusive turma, disciplina e questões.
// Com respostas: só os dados gerais (título, instruções, tipo, bimestre, prazo, tempo,
// moedas, publicação) — turma, disciplina, questões e nota máxima ficam como estão,
// para não mudar a correção de quem já respondeu.
router.put('/:id', authorize('professor', 'admin', 'super_admin'), async (req: AuthRequest, res) => {
  try {
    const user = req.user!;
    const current = await loadEditableActivity(String(req.params.id), user, 'editar');
    const locked = current.results > 0;

    const act = parseActivity({
      ...req.body,
      // Com respostas, turma e disciplina não mudam
      ...(locked ? { class_id: current.class_id, subject_id: current.subject_id } : {}),
    });
    checkDeadline(act.availableUntil, current.available_until);
    if (locked && req.body.questions !== undefined) {
      throw new HttpError(409, `${current.results} aluno(s) já responderam esta expedição: as questões não podem mais ser alteradas.`);
    }
    const cleanQuestions = locked ? null : parseQuestions(req.body.questions);

    const changedTarget = act.classId !== current.class_id || act.subjectId !== current.subject_id;
    if (changedTarget) {
      // Nota e etapa ficariam na turma antiga, com a expedição na nova
      const links = await query(
        `SELECT EXISTS (SELECT 1 FROM grade_items WHERE activity_id = $1) AS graded,
                EXISTS (SELECT 1 FROM trail_steps WHERE activity_id = $1) AS in_trail`,
        [current.id]
      );
      const { graded, in_trail } = links.rows[0];
      if (graded || in_trail) {
        throw new HttpError(409, 'Não dá para trocar a turma ou a disciplina: esta expedição '
          + (graded ? 'vale nota em uma avaliação do boletim. Remova a avaliação em Notas primeiro.'
            : 'faz parte de uma trilha. Tire a etapa da trilha primeiro.'));
      }
    }
    const classSchoolId = locked || !changedTarget
      ? current.school_id
      : await checkClassSubject(user, act.classId, act.subjectId);

    const maxScore = locked
      ? Number(current.max_score)
      : act.maxScore ?? cleanQuestions!.reduce((s, q) => s + q.score, 0);

    await withTransaction(async (db) => {
      // Segura os envios dos alunos até a edição terminar
      await db.query(`SELECT 1 FROM activities WHERE id = $1 FOR UPDATE`, [current.id]);
      // Confere de novo dentro da transação: um aluno pode ter respondido agora há pouco
      if (!locked) {
        const r = await db.query(
          `SELECT COUNT(*)::int AS n FROM activity_results WHERE activity_id = $1 AND status IN ('completed', 'late')`, [current.id]
        );
        if (r.rows[0].n > 0) {
          throw new HttpError(409, 'Um aluno acabou de responder esta expedição. Recarregue a página e tente de novo.');
        }
      }

      await db.query(
        `UPDATE activities SET school_id=$2, class_id=$3, subject_id=$4, title=$5, description=$6,
           activity_type=$7, bimester=$8, max_score=$9, coins_reward=$10, time_limit_minutes=$11,
           available_from=$12, available_until=$13, use_tri=$14, published=$15, updated_at=NOW()
         WHERE id=$1`,
        [current.id, classSchoolId, act.classId, act.subjectId, act.title, act.instructions,
         act.activityType, act.bimester, maxScore, act.coins, act.timeLimit,
         act.availableFrom, act.availableUntil, act.useTri, act.published]
      );

      // Questões iguais ficam como estão: quem está respondendo agora não é afetado
      if (cleanQuestions && !(await keepSameQuestions(db, current.id, cleanQuestions))) {
        // Quem já tinha iniciado (tempo limite) começa de novo, com as questões novas e o tempo todo
        await db.query(`DELETE FROM activity_results WHERE activity_id = $1 AND status = 'in_progress'`, [current.id]);
        // Troca as questões: remove as antigas (que só esta expedição usava) e grava as novas
        const old = await db.query(
          `DELETE FROM activity_questions WHERE activity_id = $1 RETURNING question_id`, [current.id]
        );
        const oldIds = old.rows.map((r) => r.question_id as string);
        if (oldIds.length) {
          await db.query(
            `DELETE FROM questions q
             WHERE q.id = ANY($1::uuid[])
               AND NOT EXISTS (SELECT 1 FROM activity_questions aq WHERE aq.question_id = q.id)
               AND NOT EXISTS (SELECT 1 FROM student_responses sr WHERE sr.question_id = q.id)`,
            [oldIds]
          );
        }
        await insertQuestions(db, current.id, classSchoolId, user.id, act.subjectId, cleanQuestions);
      }
    });

    res.json({ id: current.id, message: 'Expedição atualizada.' });
  } catch (err) {
    if (err instanceof HttpError) { res.status(err.status).json({ message: err.message }); return; }
    console.error('PUT /atividades/:id:', err);
    res.status(500).json({ message: 'Erro ao salvar a expedição.' });
  }
});

// ── POST /api/atividades/:id/iniciar ─────────────────────────
// Expedição com tempo limite: marca no servidor a hora em que o aluno começou.
router.post('/:id/iniciar', authorize('aluno'), async (req: AuthRequest, res) => {
  try {
    const activityId = String(req.params.id);
    const { id: studentId } = req.user!;
    const act = await query(
      `SELECT id, class_id, available_from, time_limit_minutes FROM activities WHERE id = $1 AND published = true`,
      [activityId]
    );
    const a = act.rows[0];
    if (!a || !(await studentInActivityClass(studentId, a.class_id))) {
      res.status(404).json({ message: 'Atividade não disponível.' });
      return;
    }
    if (a.available_from && new Date(a.available_from) > new Date()) {
      res.status(403).json({ message: `Esta expedição abre em ${fmtDateTimeBR(a.available_from)}.` });
      return;
    }
    await query(
      `INSERT INTO activity_results (activity_id, student_id, started_at, status)
       VALUES ($1,$2,NOW(),'in_progress')
       ON CONFLICT (activity_id, student_id) DO NOTHING`,
      [activityId, studentId]
    );
    const r = await query(`SELECT status, started_at FROM activity_results WHERE activity_id = $1 AND student_id = $2`, [activityId, studentId]);
    if (r.rows[0].status !== 'in_progress') {
      res.status(409).json({ message: 'Você já entregou esta expedição.' });
      return;
    }
    const limitMin = Number(a.time_limit_minutes) || 0;
    const left = limitMin > 0
      ? Math.max(0, Math.round(limitMin * 60 - (Date.now() - new Date(r.rows[0].started_at).getTime()) / 1000))
      : null;
    res.json({ started_at: r.rows[0].started_at, time_left_seconds: left });
  } catch (err) {
    console.error('POST /atividades/:id/iniciar:', err);
    res.status(500).json({ message: 'Erro ao iniciar a expedição.' });
  }
});

// ── POST /api/atividades/:id/submeter ────────────────────────
// Depois do prazo (ou do tempo limite, com 2 min de tolerância) a entrega vale,
// fica "Atrasada" e não ganha moedas.
const TIME_LIMIT_GRACE_MS = 2 * 60 * 1000;
router.post('/:id/submeter', authorize('aluno'), async (req: AuthRequest, res) => {
  try {
    const activityId = String(req.params.id);
    const { id: studentId } = req.user!;
    const { responses } = req.body;
    // responses: [{ question_id, alternative_id? }]

    const actCheck = await query(
      `SELECT id, class_id, max_score, coins_reward, title, available_from, available_until, time_limit_minutes
       FROM activities WHERE id = $1 AND published = true`,
      [activityId]
    );
    const activity = actCheck.rows[0];
    if (!activity || !(await studentInActivityClass(studentId, activity.class_id))) {
      res.status(404).json({ message: 'Atividade não disponível.' });
      return;
    }
    if (activity.available_from && new Date(activity.available_from) > new Date()) {
      res.status(403).json({ message: `Esta expedição abre em ${fmtDateTimeBR(activity.available_from)}.` });
      return;
    }

    // Respostas indexadas por questão
    const answerByQuestion = new Map<string, string | null>();
    for (const r of (Array.isArray(responses) ? responses : []) as { question_id?: string; alternative_id?: string }[]) {
      if (r?.question_id) answerByQuestion.set(String(r.question_id), r.alternative_id ? String(r.alternative_id) : null);
    }

    const outcome = await withTransaction(async (db) => {
      // Espera uma edição do professor em andamento e impede outra até o envio terminar
      await db.query(`SELECT 1 FROM activities WHERE id = $1 FOR SHARE`, [activityId]);
      // Trava o resultado do aluno: um envio só, mesmo com cliques simultâneos
      await db.query(
        `INSERT INTO activity_results (activity_id, student_id, started_at, status)
         VALUES ($1,$2,NOW(),'in_progress')
         ON CONFLICT (activity_id, student_id) DO NOTHING`,
        [activityId, studentId]
      );
      const current = await db.query(
        `SELECT status, started_at FROM activity_results WHERE activity_id = $1 AND student_id = $2 FOR UPDATE`,
        [activityId, studentId]
      );
      if (current.rows[0]?.status === 'completed' || current.rows[0]?.status === 'late') {
        throw new HttpError(409, 'Você já entregou esta expedição.');
      }
      const now = Date.now();
      const limitMin = Number(activity.time_limit_minutes) || 0;
      const late = (activity.available_until && now > new Date(activity.available_until).getTime())
        || (limitMin > 0 && now > new Date(current.rows[0].started_at).getTime() + limitMin * 60_000 + TIME_LIMIT_GRACE_MS);

      // Todas as questões da atividade contam para o total (as não respondidas valem 0)
      const qs = await db.query(
        `SELECT question_id, score FROM activity_questions WHERE activity_id = $1 ORDER BY order_index`,
        [activityId]
      );

      // Respostas de questões que não existem mais: a expedição foi editada enquanto o aluno
      // respondia. Não vale nota 0 — ele recarrega e responde de novo.
      const currentIds = new Set(qs.rows.map((q) => q.question_id as string));
      if ([...answerByQuestion.keys()].some((qid) => !currentIds.has(qid))) {
        throw new HttpError(409, 'Esta expedição foi alterada. Recarregue a página e responda de novo.');
      }

      let totalScore = 0;
      let maxPossible = 0;
      let correctCount = 0;

      for (const q of qs.rows as { question_id: string; score: number }[]) {
        const qScore = Number(q.score) || 1;
        maxPossible += qScore;
        const altId = answerByQuestion.get(q.question_id) ?? null;

        let isCorrect = false;
        let rawScore = 0;
        let validAltId: string | null = null;
        if (altId) {
          // A alternativa precisa ser desta questão
          const alt = await db.query(
            `SELECT is_correct, partial_score FROM question_alternatives WHERE id = $1 AND question_id = $2`,
            [altId, q.question_id]
          );
          if (alt.rows.length) {
            validAltId = altId;
            isCorrect = !!alt.rows[0].is_correct;
            rawScore = isCorrect ? 1 : Math.min(1, Math.max(0, Number(alt.rows[0].partial_score) || 0));
          }
        }
        if (isCorrect) correctCount++;
        totalScore += rawScore * qScore;

        await db.query(
          `INSERT INTO student_responses (activity_id, student_id, question_id, alternative_id, is_correct, raw_score)
           VALUES ($1,$2,$3,$4,$5,$6)
           ON CONFLICT (activity_id, student_id, question_id)
           DO UPDATE SET alternative_id = EXCLUDED.alternative_id, is_correct = EXCLUDED.is_correct,
                         raw_score = EXCLUDED.raw_score, answered_at = NOW()`,
          [activityId, studentId, q.question_id, validAltId, isCorrect, rawScore]
        );
      }

      const finalScore = maxPossible > 0
        ? Math.round((totalScore / maxPossible) * (Number(activity.max_score) || 100) * 10) / 10
        : 0;

      await db.query(
        `UPDATE activity_results SET status=$5, finished_at=NOW(), final_score=$1, raw_score=$2
         WHERE activity_id=$3 AND student_id=$4`,
        [finalScore, totalScore, activityId, studentId, late ? 'late' : 'completed']
      );

      // Atrasada: a nota vale, mas sem moedas
      const coinsReward = late ? 0 : Number(activity.coins_reward) || 0;
      await awardCoins(db, studentId, coinsReward, 'activity', activityId, `Expedição concluída: ${activity.title}`);

      return { finalScore, coinsReward, correctCount, totalQuestions: qs.rows.length, late: !!late };
    });

    // Boletim: avaliações ligadas a esta expedição recebem a nota na hora
    await syncGradesForActivity(activityId).catch((e) => console.error('sync boletim (expedição):', e));

    res.json({
      finalScore: outcome.finalScore,
      maxScore: Number(activity.max_score) || 100,
      coinsAwarded: outcome.coinsReward,
      correctCount: outcome.correctCount,
      totalQuestions: outcome.totalQuestions,
      late: outcome.late,
      message: outcome.late ? 'Entregue com atraso: a nota vale, mas sem moedas.' : 'Atividade enviada com sucesso!',
    });
  } catch (err) {
    if (err instanceof HttpError) { res.status(err.status).json({ message: err.message }); return; }
    console.error('POST /atividades/:id/submeter:', err);
    res.status(500).json({ message: 'Erro ao submeter atividade.' });
  }
});

// ── DELETE /api/atividades/:id ───────────────────────────────
router.delete('/:id', authorize('professor', 'admin', 'super_admin'), async (req: AuthRequest, res) => {
  try {
    const id = String(req.params.id);
    await loadEditableActivity(id, req.user!, 'excluir');

    const usage = await query(
      `SELECT
         (SELECT COUNT(*) FROM activity_results WHERE activity_id = $1 AND status IN ('completed', 'late'))::int AS results,
         (SELECT COUNT(*) FROM grade_items WHERE activity_id = $1)::int AS grade_items,
         (SELECT COUNT(*) FROM trail_steps WHERE activity_id = $1)::int AS trail_steps`,
      [id]
    );
    const u = usage.rows[0];
    if (u.results > 0) {
      res.status(409).json({ message: `Não dá para excluir: ${u.results} aluno(s) já responderam esta expedição.` }); return;
    }
    if (u.grade_items > 0) {
      res.status(409).json({ message: 'Não dá para excluir: esta expedição está vinculada a uma avaliação do boletim. Remova a avaliação em Notas primeiro.' }); return;
    }
    if (u.trail_steps > 0) {
      res.status(409).json({ message: 'Não dá para excluir: esta expedição faz parte de uma trilha.' }); return;
    }

    await withTransaction(async (db) => {
      const linked = await db.query(
        `SELECT question_id FROM activity_questions WHERE activity_id = $1`, [id]
      );
      const questionIds = linked.rows.map((r) => r.question_id as string);
      await db.query(`DELETE FROM activities WHERE id = $1`, [id]);
      // Apaga as questões que só esta expedição usava (as alternativas vão junto)
      if (questionIds.length) {
        await db.query(
          `DELETE FROM questions q
           WHERE q.id = ANY($1::uuid[])
             AND NOT EXISTS (SELECT 1 FROM activity_questions aq WHERE aq.question_id = q.id)
             AND NOT EXISTS (SELECT 1 FROM student_responses sr WHERE sr.question_id = q.id)`,
          [questionIds]
        );
      }
    });
    res.json({ message: 'Atividade removida.' });
  } catch (err) {
    if (err instanceof HttpError) { res.status(err.status).json({ message: err.message }); return; }
    console.error('DELETE /atividades/:id:', err);
    res.status(500).json({ message: 'Erro ao remover atividade.' });
  }
});

export default router;
