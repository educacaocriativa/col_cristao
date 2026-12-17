import { Router, Response } from 'express';
import { query, withTransaction } from '../config/database';
import { authenticate, authorize, AuthRequest } from '../middleware/auth';
import { teacherClassesSql } from '../utils/access';
import {
  cleanContent, followupSchema, normalizeConditions, peiSaveSchema, peiStatus,
  perfisDoAluno, zodMessage, type Condition, type PeiContent,
} from '../utils/pei';

// PEI (Plano Educacional Individualizado) — dado de saúde de menor.
// Quem vê e edita (decidido pelo servidor, igual ao SuperPro):
//   - super admin: todos os alunos;
//   - direção (admin) e pedagógico: os alunos da própria unidade;
//   - professor: só os alunos das turmas ativas em que dá aula;
//   - aluno e responsável: nada.
// Apagar um PEI: só direção e super admin.

const router = Router();
router.use(authenticate, authorize('super_admin', 'admin', 'pedagogico', 'professor'));

type User = NonNullable<AuthRequest['user']>;

/** Filtro SQL dos alunos que este usuário pode ver (alias da tabela users = u). */
function scopeSql(user: User, params: unknown[]): string {
  if (user.role === 'super_admin') return 'TRUE';
  if (user.role === 'admin' || user.role === 'pedagogico') {
    params.push(user.schoolId ?? null);
    return `u.school_id = $${params.length}`;
  }
  params.push(user.id);
  const p = `$${params.length}`;
  return `u.id IN (
    SELECT cs.student_id FROM class_students cs
     WHERE cs.active = true AND cs.class_id IN ${teacherClassesSql(p)})`;
}

/** Turmas ativas do aluno, separadas por vírgula. */
const CLASSES_SQL = `(
  SELECT string_agg(c.full_name, ', ' ORDER BY c.full_name)
    FROM class_students cs JOIN classes c ON c.id = cs.class_id AND c.active = true
   WHERE cs.student_id = u.id AND cs.active = true)`;

/** O aluno existe e está no escopo do usuário? Devolve os dados de identificação. */
async function studentInScope(user: User, studentId: string) {
  const params: unknown[] = [studentId];
  const scope = scopeSql(user, params);
  const r = await query(
    `SELECT u.id, u.name, u.school_id, s.name AS school_name, ${CLASSES_SQL} AS classes,
            sp.internal_enrollment
       FROM users u
       LEFT JOIN schools s ON s.id = u.school_id
       LEFT JOIN student_profiles sp ON sp.user_id = u.id
      WHERE u.id = $1 AND u.role = 'aluno' AND u.deleted_at IS NULL AND ${scope}`,
    params,
  );
  return r.rows[0] as
    | { id: string; name: string; school_id: string; school_name: string | null; classes: string | null; internal_enrollment: string | null }
    | undefined;
}

type PeiRow = {
  condition: Condition;
  extra_conditions: Condition[];
  condition_other: string | null;
  content: PeiContent & Record<string, unknown>;
  vigencia_inicio: string | null;
  proxima_revisao: string | null;
  created_at: string;
  updated_at: string;
  updated_by_name: string | null;
};

async function loadPei(studentId: string, run: typeof query = query): Promise<PeiRow | null> {
  const r = await run(
    `SELECT p.condition, p.extra_conditions, p.condition_other, p.content,
            to_char(p.vigencia_inicio, 'YYYY-MM-DD') AS vigencia_inicio,
            to_char(p.proxima_revisao, 'YYYY-MM-DD') AS proxima_revisao,
            p.created_at, p.updated_at, uu.name AS updated_by_name
       FROM student_peis p
       LEFT JOIN users uu ON uu.id = p.updated_by
      WHERE p.student_id = $1`,
    [studentId],
  );
  return (r.rows[0] as PeiRow | undefined) ?? null;
}

function peiPayload(pei: PeiRow | null) {
  if (!pei) return null;
  return { ...pei, status: peiStatus(pei.content, pei.vigencia_inicio, pei.proxima_revisao) };
}

async function sendStudentPei(res: Response, student: NonNullable<Awaited<ReturnType<typeof studentInScope>>>, status = 200, saved?: PeiRow) {
  const pei = saved ?? await loadPei(student.id);
  res.status(status).json({
    student: {
      id: student.id, name: student.name, school_name: student.school_name,
      classes: student.classes, internal_enrollment: student.internal_enrollment,
    },
    pei: peiPayload(pei),
  });
}

// ── GET /api/pei ─────────────────────────────────────────────
// Lista dos PEIs no escopo + alunos ainda sem PEI (para criar).
router.get('/', async (req: AuthRequest, res) => {
  try {
    const params: unknown[] = [];
    const scope = scopeSql(req.user!, params);
    const [comPei, semPei] = await Promise.all([
      query(
        `SELECT u.id, u.name, s.name AS school_name, ${CLASSES_SQL} AS classes,
                p.condition, p.extra_conditions,
                to_char(p.vigencia_inicio, 'YYYY-MM-DD') AS vigencia_inicio,
                to_char(p.proxima_revisao, 'YYYY-MM-DD') AS proxima_revisao,
                p.content->'objetivos' AS objetivos,
                p.content->>'revisao_periodo' AS revisao_periodo,
                p.updated_at
           FROM student_peis p
           JOIN users u ON u.id = p.student_id AND u.role = 'aluno' AND u.deleted_at IS NULL
           LEFT JOIN schools s ON s.id = u.school_id
          WHERE ${scope}
          ORDER BY u.name`,
        params,
      ),
      query(
        `SELECT u.id, u.name, s.name AS school_name, ${CLASSES_SQL} AS classes
           FROM users u
           LEFT JOIN schools s ON s.id = u.school_id
          WHERE u.role = 'aluno' AND u.deleted_at IS NULL AND u.active = true
            AND NOT EXISTS (SELECT 1 FROM student_peis p WHERE p.student_id = u.id)
            AND ${scope}
          ORDER BY u.name
          LIMIT 3000`,
        params,
      ),
    ]);

    const peis = comPei.rows.map((r) => {
      const objetivos = Array.isArray(r.objetivos) ? (r.objetivos as { texto?: string; situacao?: string }[]) : [];
      return {
        id: r.id,
        name: r.name,
        school_name: r.school_name,
        classes: r.classes,
        condition: r.condition,
        extra_conditions: r.extra_conditions,
        proxima_revisao: r.proxima_revisao,
        revisao_periodo: r.revisao_periodo,
        objetivos_total: objetivos.length,
        objetivos_alcancados: objetivos.filter((o) => o?.situacao === 'alcancado').length,
        status: peiStatus({ objetivos }, r.vigencia_inicio, r.proxima_revisao),
        updated_at: r.updated_at,
      };
    });
    res.json({ peis, sem_pei: semPei.rows });
  } catch (err) {
    console.error('GET /pei:', err);
    res.status(500).json({ message: 'Erro ao listar os PEIs.' });
  }
});

// ── GET /api/pei/bncc?search= ────────────────────────────────
// Sugestões de habilidades para os objetivos (a tela de BNCC é só do super admin).
router.get('/bncc', async (req: AuthRequest, res) => {
  try {
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
    if (search.length < 2) { res.json([]); return; }
    // Sem diferenciar acentos: "numeros" acha "números" (e vice-versa).
    const semAcento = (expr: string) =>
      `translate(lower(${expr}), 'áàâãäéèêëíìîïóòôõöúùûüçñ', 'aaaaaeeeeiiiiooooouuuucn')`;
    const r = await query(
      `SELECT code, description FROM bncc_skills
        WHERE code ILIKE $1 OR ${semAcento('description')} LIKE ${semAcento('$2')}
        ORDER BY (code ILIKE $1) DESC, code
        LIMIT 15`,
      [`${search.replace(/[\\%_]/g, '\\$&')}%`, `%${search.replace(/[\\%_]/g, '\\$&')}%`],
    );
    res.json(r.rows);
  } catch (err) {
    console.error('GET /pei/bncc:', err);
    res.status(500).json({ message: 'Erro ao buscar habilidades.' });
  }
});

// ── GET /api/pei/:id ─────────────────────────────────────────
router.get('/:id', async (req: AuthRequest, res) => {
  try {
    const student = await studentInScope(req.user!, String(req.params.id));
    if (!student) { res.status(404).json({ message: 'Aluno não encontrado.' }); return; }
    await sendStudentPei(res, student);
  } catch (err) {
    console.error('GET /pei/:id:', err);
    res.status(500).json({ message: 'Erro ao carregar o PEI.' });
  }
});

// ── PUT /api/pei/:id ─────────────────────────────────────────
// Cria ou salva o PEI inteiro (o editor manda o plano completo). `base` evita que duas
// pessoas editando juntas apaguem o trabalho uma da outra: se o PEI mudou, devolve 409
// com a versão atual, e a tela junta as duas.
router.put('/:id', async (req: AuthRequest, res) => {
  try {
    const student = await studentInScope(req.user!, String(req.params.id));
    if (!student) { res.status(404).json({ message: 'Aluno não encontrado.' }); return; }

    const parsed = peiSaveSchema.safeParse(req.body ?? null);
    if (!parsed.success) { res.status(400).json({ message: zodMessage(parsed.error) }); return; }
    const body = parsed.data;

    const { condition, extra_conditions } = normalizeConditions(body.condition, body.extra_conditions);
    const temOutros = condition === 'other' || extra_conditions.includes('other');
    const conditionOther = temOutros ? (body.condition_other ?? '').trim() : '';
    if (temOutros && !conditionOther) {
      res.status(400).json({ message: 'Selecione uma opção em "Outros" ou descreva a condição conforme o laudo.' });
      return;
    }

    // Perfil de adaptação (base para a prova adaptada) sai do diagnóstico.
    const content = { ...cleanContent(body.pei), ...perfisDoAluno(condition, extra_conditions) };

    const values = [
      student.id, condition, extra_conditions, conditionOther || null, JSON.stringify(content),
      body.vigencia_inicio ?? null, body.proxima_revisao ?? null, req.user!.id,
    ];
    const saved = await withTransaction(async (client) => {
      const cur = await client.query('SELECT updated_at FROM student_peis WHERE student_id = $1 FOR UPDATE', [student.id]);
      const atual = cur.rows[0] ? new Date(cur.rows[0].updated_at).toISOString() : null;
      if (atual !== body.base) return null;
      const r = await client.query(
        atual === null
          ? `INSERT INTO student_peis
               (student_id, condition, extra_conditions, condition_other, content,
                vigencia_inicio, proxima_revisao, created_by, updated_by)
             VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $8, $8)
             ON CONFLICT (student_id) DO NOTHING`
          : `UPDATE student_peis SET condition = $2, extra_conditions = $3, condition_other = $4, content = $5::jsonb,
                    vigencia_inicio = $6, proxima_revisao = $7, updated_by = $8
              WHERE student_id = $1`,
        values,
      );
      // 0 linhas: outra pessoa criou o PEI neste instante.
      return r.rowCount ? loadPei(student.id, (text, params) => client.query(text, params)) : null;
    });
    if (!saved) {
      const current = peiPayload(await loadPei(student.id));
      res.status(409).json({
        code: 'PEI_CHANGED', current,
        message: current ? 'Este PEI foi alterado em outra tela. Recarregue a página para ver a versão atual.'
          : 'Este PEI foi apagado em outra tela.',
      });
      return;
    }
    await sendStudentPei(res, student, 200, saved);
  } catch (err) {
    console.error('PUT /pei/:id:', err);
    res.status(500).json({ message: 'Erro ao salvar o PEI.' });
  }
});

// ── POST /api/pei/:id/acompanhamentos ────────────────────────
// Registra a evolução do ciclo (entra no histórico do PEI).
router.post('/:id/acompanhamentos', async (req: AuthRequest, res) => {
  try {
    const student = await studentInScope(req.user!, String(req.params.id));
    if (!student) { res.status(404).json({ message: 'Aluno não encontrado.' }); return; }

    const parsed = followupSchema.safeParse(req.body ?? null);
    if (!parsed.success) { res.status(400).json({ message: zodMessage(parsed.error) }); return; }
    const f = parsed.data;

    const ok = await withTransaction(async (client) => {
      const cur = await client.query(
        `SELECT content FROM student_peis WHERE student_id = $1 FOR UPDATE`,
        [student.id],
      );
      if (!cur.rows[0]) return false;
      const content = (cur.rows[0].content ?? {}) as PeiContent;
      const objetivos = content.objetivos ?? [];
      const ciclos = [...(content.ciclos ?? [])];
      if (ciclos.length >= 40) throw Object.assign(new Error('limite'), { status: 400 });
      ciclos.push({
        rotulo: f.rotulo,
        descricao: f.evolucao,
        ...(f.barreiras_permanecem ? { barreiras_permanecem: f.barreiras_permanecem } : {}),
        encaminhamento: f.encaminhamento,
        status: 'concluido',
        obj_alcancados: objetivos.filter((o) => o.situacao === 'alcancado').length,
        obj_total: objetivos.length,
        data: new Date().toISOString(),
      });
      await client.query(
        `UPDATE student_peis SET content = $2::jsonb, updated_by = $3 WHERE student_id = $1`,
        [student.id, JSON.stringify({ ...content, ciclos }), req.user!.id],
      );
      return true;
    });
    if (!ok) {
      res.status(409).json({ message: 'O aluno precisa ter um PEI para registrar acompanhamento.' });
      return;
    }
    await sendStudentPei(res, student, 201);
  } catch (err) {
    if ((err as { status?: number }).status === 400) {
      res.status(400).json({ message: 'Limite de 40 registros de acompanhamento atingido.' });
      return;
    }
    console.error('POST /pei/:id/acompanhamentos:', err);
    res.status(500).json({ message: 'Erro ao registrar o acompanhamento.' });
  }
});

// ── DELETE /api/pei/:id ──────────────────────────────────────
router.delete('/:id', authorize('admin', 'super_admin'), async (req: AuthRequest, res) => {
  try {
    const student = await studentInScope(req.user!, String(req.params.id));
    if (!student) { res.status(404).json({ message: 'Aluno não encontrado.' }); return; }
    const r = await query(`DELETE FROM student_peis WHERE student_id = $1`, [student.id]);
    if (!r.rowCount) { res.status(404).json({ message: 'Este aluno não tem PEI.' }); return; }
    res.status(204).end();
  } catch (err) {
    console.error('DELETE /pei/:id:', err);
    res.status(500).json({ message: 'Erro ao apagar o PEI.' });
  }
});

export default router;
