import { Router } from 'express';
import { PoolClient } from 'pg';
import { query, withTransaction } from '../config/database';
import { authenticate, authorize, AuthRequest } from '../middleware/auth';
import { syncGradesForActivity } from '../utils/gradebook';

const router = Router();
router.use(authenticate);

const ACTIVITY_TYPES = ['atividade', 'prova', 'simulado', 'tarefa', 'leitura'];
const DIFFICULTIES = ['facil', 'medio', 'dificil'];
/** Tipos de questão que já podem ser guardados e corrigidos de verdade. */
const SUPPORTED_QUESTION_TYPES = ['multipla_escolha', 'verdadeiro_falso'];
const MAX_ALTERNATIVES = 10;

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
    `SELECT 1 FROM class_students WHERE class_id = $1 AND student_id = $2 AND active = true`,
    [classId, studentId]
  );
  return r.rows.length > 0;
}

// ── GET /api/atividades ──────────────────────────────────────
router.get('/', async (req: AuthRequest, res) => {
  try {
    const { role, id: userId, schoolId } = req.user!;
    const { class_id, subject_id, bimester, published } = req.query;

    let sql = `
      SELECT a.id, a.title, a.activity_type, a.bimester, a.published, a.class_id, a.subject_id,
             a.time_limit_minutes, a.available_from, a.available_until,
             a.max_score, a.created_at,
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
      sql = sql.replace('WHERE a.school_id = $1', `WHERE a.creator_id = $1`);
      params[0] = userId;
    }
    if (role === 'aluno') {
      sql = sql.replace('WHERE a.school_id = $1', `
        WHERE a.class_id IN (SELECT class_id FROM class_students WHERE student_id = $1 AND active = true)
        AND a.published = true`);
      params[0] = userId;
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
    const { role, id: userId } = req.user!;
    const isStudent = role === 'aluno';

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

    // Aluno só vê expedições publicadas da própria turma
    if (isStudent) {
      const a = ativ.rows[0];
      if (!a.published || !(await studentInActivityClass(userId, a.class_id))) {
        res.status(404).json({ message: 'Atividade não encontrada.' });
        return;
      }
    }

    // Para o aluno, o gabarito (is_correct e partial_score) nunca sai do servidor
    const questions = await query(
      `SELECT q.id, q.question_type, q.difficulty, q.bloom_level, q.command, q.context,
              q.media_urls, q.tri_difficulty, q.tri_discrimination, q.tri_guessing,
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
      [id, isStudent]
    );

    // For student: get their previous result if any
    let studentResult = null;
    if (isStudent) {
      const sr = await query(
        `SELECT status, final_score, finished_at FROM activity_results
         WHERE activity_id = $1 AND student_id = $2`,
        [id, userId]
      );
      if (sr.rows.length) studentResult = sr.rows[0];
    }

    res.json({ ...ativ.rows[0], questions: questions.rows, studentResult });
  } catch (err) {
    console.error('GET /atividades/:id:', err);
    res.status(500).json({ message: 'Erro ao buscar atividade.' });
  }
});

// ── POST /api/atividades ─────────────────────────────────────
interface IncomingAlternative { text?: string; is_correct?: boolean; partial_score?: number }
interface IncomingQuestion {
  question_type?: string; type?: string;
  difficulty?: string; bloom_level?: string; bloom?: string;
  context?: string | null; command?: string; score?: number;
  bncc_code?: string | null;
  alternatives?: IncomingAlternative[];
}

router.post('/', authorize('professor', 'admin', 'pedagogico', 'super_admin'), async (req: AuthRequest, res) => {
  try {
    const { role, schoolId: userSchoolId, id: creatorId } = req.user!;
    const {
      title, activity_type, subject_id, class_id, bimester,
      time_limit_minutes, available_from, available_until,
      max_score, instructions, use_tri, published, coins_reward,
      questions: questionList,
    } = req.body;

    // ── Validação dos dados gerais ──
    const cleanTitle = typeof title === 'string' ? title.trim() : '';
    if (!cleanTitle) { res.status(400).json({ message: 'Informe o título da expedição.' }); return; }
    if (cleanTitle.length > 255) { res.status(400).json({ message: 'O título pode ter no máximo 255 caracteres.' }); return; }
    if (!ACTIVITY_TYPES.includes(activity_type)) { res.status(400).json({ message: 'Tipo de atividade inválido.' }); return; }
    if (!class_id || !subject_id) { res.status(400).json({ message: 'Escolha a turma e a disciplina.' }); return; }
    const bim = bimester === undefined || bimester === null || bimester === '' ? null : Number(bimester);
    if (bim !== null && !(Number.isInteger(bim) && bim >= 1 && bim <= 4)) {
      res.status(400).json({ message: 'Bimestre inválido (use 1 a 4).' }); return;
    }
    const coins = coins_reward === undefined || coins_reward === null || coins_reward === '' ? 0 : Number(coins_reward);
    if (!Number.isInteger(coins) || coins < 0 || coins > 1000) {
      res.status(400).json({ message: 'A recompensa em moedas deve ser um número inteiro entre 0 e 1000.' }); return;
    }
    const timeLimit = time_limit_minutes ? Number(time_limit_minutes) : null;
    if (timeLimit !== null && !(Number.isInteger(timeLimit) && timeLimit > 0)) {
      res.status(400).json({ message: 'O tempo limite deve ser um número inteiro de minutos.' }); return;
    }

    // ── Validação das questões ──
    if (!Array.isArray(questionList) || !questionList.length) {
      res.status(400).json({ message: 'Adicione pelo menos uma questão.' }); return;
    }
    const questions = (questionList as IncomingQuestion[]).map((q, i) => {
      const n = i + 1;
      const qType = q.question_type ?? q.type ?? '';
      if (!SUPPORTED_QUESTION_TYPES.includes(qType)) {
        return { error: `Questão ${n}: por enquanto só dá para publicar questões de Múltipla Escolha e Verdadeiro/Falso.` };
      }
      const command = typeof q.command === 'string' ? q.command.trim() : '';
      if (!command) return { error: `Questão ${n}: escreva o enunciado.` };
      const score = Number(q.score ?? 1);
      if (!(score > 0)) return { error: `Questão ${n}: a pontuação deve ser maior que zero.` };
      const alts = Array.isArray(q.alternatives) ? q.alternatives : [];
      if (alts.length < 2) return { error: `Questão ${n}: precisa de pelo menos 2 alternativas.` };
      if (alts.length > MAX_ALTERNATIVES) return { error: `Questão ${n}: no máximo ${MAX_ALTERNATIVES} alternativas.` };
      if (alts.some((a) => !String(a.text ?? '').trim())) return { error: `Questão ${n}: preencha o texto de todas as alternativas.` };
      if (!alts.some((a) => a.is_correct)) return { error: `Questão ${n}: marque a alternativa correta.` };
      return {
        q: {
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
        },
      };
    });
    const firstError = questions.find((x) => 'error' in x);
    if (firstError && 'error' in firstError) { res.status(400).json({ message: firstError.error }); return; }
    const cleanQuestions = questions.map((x) => (x as { q: NonNullable<(typeof questions)[number]['q']> }).q);

    // ── Acesso: turma, disciplina e professor ──
    const turma = await query(`SELECT school_id FROM classes WHERE id = $1 AND active = true`, [class_id]);
    if (!turma.rows.length) { res.status(404).json({ message: 'Turma não encontrada.' }); return; }
    const classSchoolId = turma.rows[0].school_id as string;
    if (role !== 'super_admin' && classSchoolId !== userSchoolId) {
      res.status(403).json({ message: 'Você não tem acesso a esta turma.' }); return;
    }
    const link = await query(
      `SELECT csub.teacher_id FROM class_subjects csub
       JOIN subjects s ON s.id = csub.subject_id AND s.active = true
       WHERE csub.class_id = $1 AND csub.subject_id = $2`,
      [class_id, subject_id]
    );
    if (!link.rows.length) { res.status(400).json({ message: 'Esta disciplina não faz parte da turma.' }); return; }
    if (role === 'professor' && !link.rows.some((r) => r.teacher_id === creatorId)) {
      res.status(403).json({ message: 'Você não leciona esta disciplina nesta turma.' }); return;
    }

    const totalScore = cleanQuestions.reduce((s, q) => s + q.score, 0);
    const maxScore = Number(max_score) > 0 ? Number(max_score) : totalScore;

    // ── Gravação: tudo ou nada ──
    const activityId = await withTransaction(async (db) => {
      const actResult = await db.query(
        `INSERT INTO activities (school_id, class_id, subject_id, creator_id, title, description,
          activity_type, bimester, max_score, coins_reward, time_limit_minutes, available_from, available_until,
          use_tri, published)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) RETURNING id`,
        [classSchoolId, class_id, subject_id, creatorId, cleanTitle, instructions || null,
         activity_type, bim, maxScore, coins, timeLimit,
         available_from || null, available_until || null, use_tri ?? true, published ?? false]
      );
      const newId = actResult.rows[0].id as string;

      for (let i = 0; i < cleanQuestions.length; i++) {
        const q = cleanQuestions[i];
        const qResult = await db.query(
          `INSERT INTO questions (school_id, creator_id, subject_id, question_type, difficulty,
            bloom_level, context, command, bncc_skill_id)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,
                   (SELECT id FROM bncc_skills WHERE UPPER(code) = $9 ORDER BY created_at LIMIT 1))
           RETURNING id`,
          [classSchoolId, creatorId, subject_id, q.type, q.difficulty, q.bloom, q.context, q.command, q.bncc]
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
          [newId, questionId, i, q.score]
        );
      }
      return newId;
    });

    res.status(201).json({ id: activityId, message: 'Atividade criada com sucesso.' });
  } catch (err) {
    console.error('POST /atividades:', err);
    res.status(500).json({ message: 'Erro ao criar atividade.' });
  }
});

// ── POST /api/atividades/:id/submeter ────────────────────────
router.post('/:id/submeter', authorize('aluno'), async (req: AuthRequest, res) => {
  try {
    const activityId = String(req.params.id);
    const { id: studentId } = req.user!;
    const { responses, started_at } = req.body;
    // responses: [{ question_id, alternative_id? }]

    const actCheck = await query(
      `SELECT id, class_id, max_score, coins_reward, title FROM activities WHERE id = $1 AND published = true`,
      [activityId]
    );
    const activity = actCheck.rows[0];
    if (!activity || !(await studentInActivityClass(studentId, activity.class_id))) {
      res.status(404).json({ message: 'Atividade não disponível.' });
      return;
    }

    // Respostas indexadas por questão (ignora questões que não são desta atividade)
    const answerByQuestion = new Map<string, string | null>();
    for (const r of (Array.isArray(responses) ? responses : []) as { question_id?: string; alternative_id?: string }[]) {
      if (r?.question_id) answerByQuestion.set(String(r.question_id), r.alternative_id ? String(r.alternative_id) : null);
    }

    const outcome = await withTransaction(async (db) => {
      // Trava o resultado do aluno: um envio só, mesmo com cliques simultâneos
      await db.query(
        `INSERT INTO activity_results (activity_id, student_id, started_at, status)
         VALUES ($1,$2,$3,'in_progress')
         ON CONFLICT (activity_id, student_id) DO NOTHING`,
        [activityId, studentId, started_at || new Date()]
      );
      const current = await db.query(
        `SELECT status FROM activity_results WHERE activity_id = $1 AND student_id = $2 FOR UPDATE`,
        [activityId, studentId]
      );
      if (current.rows[0]?.status === 'completed') {
        throw new HttpError(409, 'Você já entregou esta expedição.');
      }

      // Todas as questões da atividade contam para o total (as não respondidas valem 0)
      const qs = await db.query(
        `SELECT question_id, score FROM activity_questions WHERE activity_id = $1 ORDER BY order_index`,
        [activityId]
      );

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
        `UPDATE activity_results SET status='completed', finished_at=NOW(), final_score=$1, raw_score=$2
         WHERE activity_id=$3 AND student_id=$4`,
        [finalScore, totalScore, activityId, studentId]
      );

      const coinsReward = Number(activity.coins_reward) || 0;
      await awardCoins(db, studentId, coinsReward, 'activity', activityId, `Expedição concluída: ${activity.title}`);

      return { finalScore, coinsReward, correctCount, totalQuestions: qs.rows.length };
    });

    // Boletim: avaliações ligadas a esta expedição recebem a nota na hora
    await syncGradesForActivity(activityId).catch((e) => console.error('sync boletim (expedição):', e));

    res.json({
      finalScore: outcome.finalScore,
      maxScore: Number(activity.max_score) || 100,
      coinsAwarded: outcome.coinsReward,
      correctCount: outcome.correctCount,
      totalQuestions: outcome.totalQuestions,
      message: 'Atividade enviada com sucesso!',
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
    const { role, id: userId, schoolId } = req.user!;

    const found = await query(`SELECT creator_id, school_id FROM activities WHERE id = $1`, [id]);
    const act = found.rows[0];
    if (!act) { res.status(404).json({ message: 'Atividade não encontrada.' }); return; }
    if (role === 'professor' && act.creator_id !== userId) {
      res.status(403).json({ message: 'Você só pode excluir expedições criadas por você.' }); return;
    }
    if (role === 'admin' && act.school_id !== schoolId) {
      res.status(403).json({ message: 'Esta expedição é de outra unidade.' }); return;
    }

    const usage = await query(
      `SELECT
         (SELECT COUNT(*) FROM activity_results WHERE activity_id = $1)::int AS results,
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

    await query(`DELETE FROM activities WHERE id = $1`, [id]);
    res.json({ message: 'Atividade removida.' });
  } catch (err) {
    console.error('DELETE /atividades/:id:', err);
    res.status(500).json({ message: 'Erro ao remover atividade.' });
  }
});

export default router;
