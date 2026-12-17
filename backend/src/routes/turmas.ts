import { Router } from 'express';
import { query, withTransaction } from '../config/database';
import { authenticate, authorize, AuthRequest } from '../middleware/auth';
import { describeLinkIssues, linkTeacherToClass, setSubjectTeacher, unlinkIdleTeachers } from '../utils/teacherLinks';
import { syncBimesterGrades } from '../utils/gradebook';
import { subjectStyle, titleCaseSubject, uniqueSubjectCode } from '../utils/subjectStyle';
import { familyClassIds } from '../utils/access';

const router = Router();
router.use(authenticate);

// ── Helper: award coins ───────────────────────────────────────
async function awardCoins(userId: string, amount: number, reason: string, refId?: string, description?: string) {
  if (amount <= 0) return;
  await query(
    `INSERT INTO student_coins (user_id, balance, total_earned)
     VALUES ($1, $2, $2)
     ON CONFLICT (user_id)
     DO UPDATE SET balance = student_coins.balance + $2,
                   total_earned = student_coins.total_earned + $2,
                   updated_at = NOW()`,
    [userId, amount]
  );
  await query(
    `INSERT INTO coin_transactions (user_id, amount, reason, reference_id, description)
     VALUES ($1, $2, $3, $4, $5)`,
    [userId, amount, reason, refId || null, description || null]
  );
}

const VALID_SHIFTS = ['manha', 'tarde', 'noturno', 'integral'];
const TURMA_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// ── Acesso à turma ───────────────────────────────────────────
// super_admin: todas · admin/pedagógico: turmas da própria unidade ·
// professor: só turmas em que dá aula · demais perfis: nenhuma.
async function classAccess(req: AuthRequest, classId: string): Promise<{ schoolId: string } | null> {
  const { role, schoolId, id: userId } = req.user!;
  if (!TURMA_UUID_RE.test(String(classId))) return null;
  const r = await query(`SELECT school_id FROM classes WHERE id = $1 AND active = true`, [classId]);
  const turma = r.rows[0];
  if (!turma) return null;
  if (role === 'super_admin') return { schoolId: turma.school_id };
  if (turma.school_id !== schoolId) return null;
  if (role === 'admin' || role === 'pedagogico') return { schoolId: turma.school_id };
  if (role === 'professor') {
    const t = await query(
      `SELECT 1 FROM class_teachers WHERE class_id = $1 AND teacher_id = $2
       UNION SELECT 1 FROM class_subjects WHERE class_id = $1 AND teacher_id = $2 LIMIT 1`,
      [classId, userId]
    );
    return t.rows.length ? { schoolId: turma.school_id } : null;
  }
  return null;
}

/** O professor leciona esta disciplina nesta turma? (outros perfis: sempre sim) */
async function teachesSubject(req: AuthRequest, classId: string, subjectId: string): Promise<boolean> {
  if (req.user!.role !== 'professor') return true;
  const r = await query(
    `SELECT 1 FROM class_subjects WHERE class_id = $1 AND subject_id = $2 AND teacher_id = $3`,
    [classId, subjectId, req.user!.id]
  );
  return r.rows.length > 0;
}

/** Hoje no horário de Brasília, como AAAA-MM-DD. */
function todayBR(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
}

// ── Helpers de importação ────────────────────────────────────
const SHIFT_SYNONYMS: Record<string, string> = {
  manha: 'manha', matutino: 'manha',
  tarde: 'tarde', vespertino: 'tarde',
  noite: 'noturno', noturno: 'noturno',
  integral: 'integral',
};

/** Turno da planilha: vazio = manhã; não reconhecido → null (a linha é recusada). */
function normalizeShift(raw: unknown): string | null {
  const k = String(raw ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
  if (!k) return 'manha';
  return Object.keys(SHIFT_SYNONYMS).includes(k) ? SHIFT_SYNONYMS[k] : null;
}

// Resolve um grade_level por id OU nome; cria se não existir.
async function resolveGradeLevel(idOrName: { id?: string; name?: string }): Promise<{ id: string; name: string } | null> {
  if (idOrName.id) {
    const r = await query(`SELECT id, name FROM grade_levels WHERE id = $1`, [idOrName.id]);
    if (r.rows.length) return r.rows[0];
  }
  const name = idOrName.name?.trim();
  if (!name) return null;
  const existing = await query(
    `SELECT id, name FROM grade_levels WHERE LOWER(name) = LOWER($1) LIMIT 1`,
    [name]
  );
  if (existing.rows.length) return existing.rows[0];
  // cria novo com segmento genérico e order_index ao final
  const maxOrder = await query(`SELECT COALESCE(MAX(order_index), 0) AS mx FROM grade_levels`);
  const nextOrder = Number(maxOrder.rows[0].mx) + 1;
  const created = await query(
    `INSERT INTO grade_levels (name, order_index, segment, max_alternatives)
     VALUES ($1, $2, 'custom', 4) RETURNING id, name`,
    [name, nextOrder]
  );
  return created.rows[0];
}

// Resolve/cria um subject por nome na escola. Desativada não entra na turma: devolve só o nome, para avisar.
async function resolveSubjectByName(schoolId: string, name: string): Promise<{ id: string } | { inactive: string } | null> {
  const clean = name.trim();
  if (!clean) return null;
  const existing = await query(
    `SELECT id, name, active FROM subjects
     WHERE LOWER(TRIM(name)) = LOWER($1) AND (school_id = $2 OR school_id IS NULL)
     ORDER BY active DESC, (school_id = $2) DESC
     LIMIT 1`,
    [clean, schoolId]
  );
  const found = existing.rows[0];
  if (found) return found.active ? { id: found.id } : { inactive: found.name };
  // Cria já padronizada: "artes" → "Artes", ícone/cor pelo nome e código único na unidade
  const niceName = titleCaseSubject(clean);
  const { icon, color } = subjectStyle(niceName);
  const code = await uniqueSubjectCode(schoolId, niceName);
  const created = await query(
    `INSERT INTO subjects (school_id, name, code, color, icon, active)
     VALUES ($1, $2, $3, $4, $5, true) RETURNING id`,
    [schoolId, niceName, code, color, icon]
  );
  return { id: created.rows[0].id };
}

// Turma repetida = mesma unidade, mesmo ano letivo, mesma série, mesmo nome
// (sem diferenciar maiúsculas/espaços) e mesmo turno. Turnos diferentes são
// turmas diferentes. Turmas desativadas não contam.
async function classExists(schoolId: string, ayId: string, gradeLevelId: string, name: string, shift: string): Promise<boolean> {
  const r = await query(
    `SELECT 1 FROM classes
     WHERE school_id = $1 AND academic_year_id = $2 AND grade_level_id = $3
       AND LOWER(TRIM(name)) = LOWER(TRIM($4)) AND shift = $5 AND active = true
     LIMIT 1`,
    [schoolId, ayId, gradeLevelId, name, shift]
  );
  return r.rows.length > 0;
}

// ── Ano letivo ───────────────────────────────────────────────
const ACADEMIC_YEAR_MESSAGE = 'Ano letivo inválido: escolha o ano atual ou o próximo.';
const currentYearBR = () => Number(todayBR().slice(0, 4));

/** Ano letivo pedido no cadastro: o atual (padrão) ou o próximo. Outro valor → null. */
function parseAcademicYear(raw: unknown): number | null {
  const current = currentYearBR();
  if (raw === undefined || raw === null || raw === '') return current;
  const y = Number(raw);
  return y === current || y === current + 1 ? y : null;
}

/** Id do ano letivo da unidade; cria se ainda não existir. */
async function academicYearId(schoolId: string, year: number): Promise<string> {
  const existing = await query(
    `SELECT id FROM academic_years WHERE school_id = $1 AND year = $2 LIMIT 1`,
    [schoolId, year]
  );
  if (existing.rows.length) return existing.rows[0].id;
  const created = await query(
    `INSERT INTO academic_years (school_id, year, start_date, end_date, active)
     VALUES ($1,$2,$3,$4,true) RETURNING id`,
    [schoolId, year, `${year}-02-01`, `${year}-12-15`]
  );
  return created.rows[0].id;
}

/**
 * Nome completo da turma nova: "1º Ano | Alfa". Leva o ano — "1º Ano | Alfa (2027)" —
 * quando é do próximo ano ou quando já há uma turma ativa com o mesmo nome em outro
 * ano letivo. As importações acham a turma pelo nome, e as listas mostram só ele.
 */
async function newClassFullName(schoolId: string, ayId: string, year: number, base: string): Promise<string> {
  if (year > currentYearBR()) return `${base} (${year})`;
  const same = await query(
    `SELECT 1 FROM classes WHERE school_id = $1 AND academic_year_id <> $2 AND active = true
       AND LOWER(TRIM(full_name)) = LOWER($3) LIMIT 1`,
    [schoolId, ayId, base]
  );
  return same.rows.length ? `${base} (${year})` : base;
}

const DUPLICATE_CLASS_MESSAGE = 'Turma já existe (mesmo nome, ano/série, turno e ano letivo nesta unidade).';

// ── POST /api/turmas/import — importar turmas em lote ────────
router.post('/import', authorize('admin', 'super_admin'), async (req: AuthRequest, res) => {
  try {
    const { schoolId: userSchoolId } = req.user!;
    const { turmas: rows } = req.body;

    if (!Array.isArray(rows) || rows.length === 0) {
      return res.status(400).json({ message: 'Nenhuma turma para importar.' });
    }

    if (!userSchoolId) return res.status(400).json({ message: 'Escolha a unidade das turmas.' });
    const year = parseAcademicYear(req.body.academic_year);
    if (!year) return res.status(400).json({ message: ACADEMIC_YEAR_MESSAGE });
    const ayId = await academicYearId(userSchoolId, year);

    type ImportResult = { row: number; name: string; success: boolean; error?: string; warnings?: string[] };
    const results: ImportResult[] = [];

    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      const rowNum = i + 1;

      if (typeof r?.name !== 'string' || !r.name.trim()) {
        results.push({ row: rowNum, name: `Linha ${rowNum}`, success: false, error: 'nome_turma é obrigatório.' });
        continue;
      }
      if (r.name.trim().length > 100) {
        results.push({ row: rowNum, name: r.name.trim(), success: false, error: 'O nome da turma pode ter no máximo 100 caracteres.' });
        continue;
      }
      if (typeof r.grade_level_name === 'string' && r.grade_level_name.trim().length > 100) {
        results.push({ row: rowNum, name: r.name.trim(), success: false, error: 'O ano/série pode ter no máximo 100 caracteres.' });
        continue;
      }
      const shift = normalizeShift(r.shift);
      if (!shift) {
        results.push({ row: rowNum, name: r.name.trim(), success: false, error: `Turno "${String(r.shift).trim().slice(0, 40)}" não reconhecido. Use manhã, tarde, noturno ou integral.` });
        continue;
      }

      try {
        // Resolve grade_level (por id se veio pronto, ou por nome — cria se não existir)
        const gl = await resolveGradeLevel({ id: r.grade_level_id, name: r.grade_level_name });
        if (!gl) {
          results.push({ row: rowNum, name: r.name, success: false, error: 'ano_serie ausente ou inválido.' });
          continue;
        }

        const fullName = await newClassFullName(userSchoolId, ayId, year, `${gl.name} | ${r.name.trim()}`);

        if (await classExists(userSchoolId, ayId, gl.id, r.name, shift)) {
          results.push({ row: rowNum, name: fullName, success: false, error: DUPLICATE_CLASS_MESSAGE });
          continue;
        }

        const classRes = await query(
          `INSERT INTO classes (school_id, academic_year_id, grade_level_id, name, full_name, shift)
           VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
          [userSchoolId, ayId, gl.id, r.name.trim(), fullName, shift]
        );
        const classId = classRes.rows[0].id;

        // Resolve subject_ids (pelos IDs já prontos ou pelos nomes — cria se não existir)
        // Só disciplinas desta unidade (ids de outra unidade são ignorados)
        const askedIds = (Array.isArray(r.subject_ids) ? r.subject_ids : []).map(String).filter((s: string) => TURMA_UUID_RE.test(s));
        const subjectIds: string[] = askedIds.length
          ? (await query(`SELECT id FROM subjects WHERE id = ANY($1::uuid[]) AND school_id = $2 AND active = true`, [askedIds, userSchoolId])).rows.map((x) => x.id as string)
          : [];
        const warnings: string[] = [];
        if (Array.isArray(r.subject_names)) {
          for (const sn of r.subject_names as string[]) {
            const sub = await resolveSubjectByName(userSchoolId, sn);
            if (sub && 'inactive' in sub) {
              warnings.push(`${sub.inactive} está desativada e não entrou na turma. Reative em Disciplinas e depois inclua na turma.`);
            } else if (sub && !subjectIds.includes(sub.id)) subjectIds.push(sub.id);
          }
        }

        for (const sid of subjectIds) {
          await query(
            `INSERT INTO class_subjects (class_id, subject_id)
             SELECT $1, $2
             WHERE NOT EXISTS (SELECT 1 FROM class_subjects WHERE class_id=$1 AND subject_id=$2)`,
            [classId, sid]
          );
        }

        results.push({ row: rowNum, name: fullName, success: true, ...(warnings.length ? { warnings } : {}) });
      } catch (err: any) {
        console.error(`POST /turmas/import linha ${rowNum}:`, err);
        const msg =
          err.code === '23505' ? 'Turma duplicada.' :
          err.code === '23514' ? `Valor inválido: ${err.constraint ?? 'check'}` :
          err.code === '23502' ? `Campo obrigatório ausente: ${err.column ?? ''}` :
          err.message || 'Erro ao criar turma.';
        results.push({ row: rowNum, name: r.name, success: false, error: msg });
      }
    }

    const successCount = results.filter(r => r.success).length;
    res.status(207).json({ results, successCount, totalCount: rows.length });
  } catch (err) {
    console.error('POST /turmas/import:', err);
    res.status(500).json({ message: 'Erro na importação de turmas.' });
  }
});

// ── POST /api/turmas — criar turma (admin / super_admin) ─────
router.post('/', authorize('admin', 'super_admin'), async (req: AuthRequest, res) => {
  try {
    const { schoolId: userSchoolId, role } = req.user!;
    const { school_id, grade_level_id, shift: rawShift } = req.body;
    // Só o Admin geral escolhe a unidade; a direção cria sempre na própria.
    const targetSchoolId = role === 'super_admin' ? (school_id || userSchoolId) : userSchoolId;
    const name = typeof req.body.name === 'string' ? req.body.name.trim() : '';
    const shift = rawShift || 'manha';
    if (!targetSchoolId || !TURMA_UUID_RE.test(String(targetSchoolId))) return res.status(400).json({ message: 'Escolha a unidade da turma.' });
    if (role === 'super_admin') {
      const s = await query(`SELECT 1 FROM schools WHERE id = $1 AND deleted_at IS NULL`, [targetSchoolId]);
      if (!s.rows.length) return res.status(400).json({ message: 'Unidade não encontrada.' });
    }
    if (!name) return res.status(400).json({ message: 'Dê um nome à turma.' });
    if (name.length > 100) return res.status(400).json({ message: 'O nome da turma pode ter no máximo 100 caracteres.' });
    if (!VALID_SHIFTS.includes(shift)) return res.status(400).json({ message: 'Turno inválido.' });
    if (!grade_level_id || !TURMA_UUID_RE.test(String(grade_level_id))) return res.status(400).json({ message: 'Escolha o ano/série da turma.' });
    const gl = await query(`SELECT name FROM grade_levels WHERE id = $1`, [grade_level_id]);
    if (!gl.rows.length) return res.status(400).json({ message: 'Ano/série inválido.' });
    const year = parseAcademicYear(req.body.academic_year);
    if (!year) return res.status(400).json({ message: ACADEMIC_YEAR_MESSAGE });
    const ayId = await academicYearId(targetSchoolId, year);

    const fullName = await newClassFullName(targetSchoolId, ayId, year, `${gl.rows[0].name} | ${name}`);

    if (await classExists(targetSchoolId, ayId, grade_level_id, name, shift)) {
      return res.status(409).json({ message: DUPLICATE_CLASS_MESSAGE });
    }

    const result = await query(
      `INSERT INTO classes (school_id, academic_year_id, grade_level_id, name, full_name, shift)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
      [targetSchoolId, ayId, grade_level_id, name, fullName, shift]
    );
    res.status(201).json({ id: result.rows[0].id, full_name: fullName });
  } catch (err) {
    console.error('POST /turmas:', err);
    res.status(500).json({ message: 'Erro ao criar turma.' });
  }
});

// ── GET /api/turmas ──────────────────────────────────────────
// Professor: suas turmas | Admin/Pedagógico/SuperAdmin: todas da escola
router.get('/', async (req: AuthRequest, res) => {
  try {
    const { role, id: userId, schoolId } = req.user!;
    // ?inativas=1: lista as turmas desativadas (só admin e admin geral)
    const inactive = req.query.inativas === '1' && (role === 'admin' || role === 'super_admin');

    let sql: string;
    let params: unknown[];

    if (role === 'professor') {
      sql = `
        SELECT c.id, c.name, c.full_name, c.shift, ay.year AS academic_year,
               gl.name AS grade_level_name, gl.segment,
               COUNT(DISTINCT cs2.student_id)::int AS student_count,
               s.name AS school_name,
               COALESCE((
                 SELECT json_agg(json_build_object(
                   'id', csub.id,
                   'subject_id', sub.id,
                   'name', sub.name,
                   'color', sub.color,
                   'icon', sub.icon
                 ))
                 FROM class_subjects csub
                 JOIN subjects sub ON sub.id = csub.subject_id
                 WHERE csub.class_id = c.id AND sub.active = true AND csub.teacher_id = $1
               ), '[]'::json) AS subjects
        FROM classes c
        JOIN grade_levels gl ON gl.id = c.grade_level_id
        LEFT JOIN class_students cs2 ON cs2.class_id = c.id AND cs2.active = true
        JOIN schools s ON s.id = c.school_id
        LEFT JOIN academic_years ay ON ay.id = c.academic_year_id
        WHERE c.id IN (
          SELECT DISTINCT class_id FROM class_subjects WHERE teacher_id = $1
          UNION
          SELECT DISTINCT class_id FROM class_teachers WHERE teacher_id = $1
        ) AND c.active = true
        GROUP BY c.id, gl.name, gl.segment, gl.order_index, s.name, ay.year
        ORDER BY gl.order_index, c.name`;
      params = [userId];
    } else if (role === 'super_admin') {
      sql = `
        SELECT c.id, c.name, c.full_name, c.shift, ay.year AS academic_year,
               gl.name AS grade_level_name, gl.segment, gl.order_index,
               COUNT(DISTINCT cs2.student_id)::int AS student_count,
               COALESCE((
                 SELECT json_agg(json_build_object('subject_id', sub.id, 'name', sub.name) ORDER BY sub.name)
                 FROM class_subjects csub
                 JOIN subjects sub ON sub.id = csub.subject_id
                 WHERE csub.class_id = c.id AND sub.active = true
               ), '[]'::json) AS subjects,
               s.name AS school_name
        FROM classes c
        JOIN grade_levels gl ON gl.id = c.grade_level_id
        LEFT JOIN class_students cs2 ON cs2.class_id = c.id AND cs2.active = true
        JOIN schools s ON s.id = c.school_id
        LEFT JOIN academic_years ay ON ay.id = c.academic_year_id
        WHERE c.active = ${inactive ? 'false' : 'true'}
        GROUP BY c.id, gl.name, gl.segment, gl.order_index, s.name, ay.year
        ORDER BY s.name, gl.order_index, c.name`;
      params = [];
    } else {
      sql = `
        SELECT c.id, c.name, c.full_name, c.shift, ay.year AS academic_year,
               gl.name AS grade_level_name, gl.segment, gl.order_index,
               COUNT(DISTINCT cs2.student_id)::int AS student_count,
               COALESCE((
                 SELECT json_agg(json_build_object('subject_id', sub.id, 'name', sub.name) ORDER BY sub.name)
                 FROM class_subjects csub
                 JOIN subjects sub ON sub.id = csub.subject_id
                 WHERE csub.class_id = c.id AND sub.active = true
               ), '[]'::json) AS subjects,
               s.name AS school_name
        FROM classes c
        JOIN grade_levels gl ON gl.id = c.grade_level_id
        LEFT JOIN class_students cs2 ON cs2.class_id = c.id AND cs2.active = true
        JOIN schools s ON s.id = c.school_id
        LEFT JOIN academic_years ay ON ay.id = c.academic_year_id
        WHERE c.school_id = $1 AND c.active = ${inactive ? 'false' : 'true'}
          AND ($2::uuid[] IS NULL OR c.id = ANY($2::uuid[]))
        GROUP BY c.id, gl.name, gl.segment, gl.order_index, s.name, ay.year
        ORDER BY gl.order_index, c.name`;
      // Aluno e responsável: só as turmas do aluno / dos filhos. Admin e coordenação: a unidade toda.
      const onlyClasses = role === 'aluno' || role === 'pais' ? await familyClassIds(req.user!) : null;
      params = [schoolId, onlyClasses];
    }

    const result = await query(sql, params);
    res.json(result.rows);
  } catch (err) {
    console.error('GET /turmas:', err);
    res.status(500).json({ message: 'Erro ao listar turmas.' });
  }
});

// ── PUT /api/turmas/:id ──────────────────────────────────────

router.put('/:id', authorize('admin', 'super_admin'), async (req: AuthRequest, res) => {
  try {
    const { role, schoolId } = req.user!;
    const { name, shift, grade_level_id } = req.body;

    const current = await query(
      `SELECT c.id, c.school_id, c.academic_year_id, c.grade_level_id, c.name, c.shift, c.full_name, ay.year
       FROM classes c LEFT JOIN academic_years ay ON ay.id = c.academic_year_id
       WHERE c.id = $1 AND c.active = true`,
      [req.params.id]
    );
    const turma = current.rows[0];
    // Admin só edita turma da própria unidade
    if (!turma || (role !== 'super_admin' && turma.school_id !== schoolId)) {
      return res.status(404).json({ message: 'Turma não encontrada.' });
    }

    if (name !== undefined && !String(name).trim()) {
      return res.status(400).json({ message: 'O nome da turma não pode ficar vazio.' });
    }
    if (name !== undefined && String(name).trim().length > 100) {
      return res.status(400).json({ message: 'O nome da turma pode ter no máximo 100 caracteres.' });
    }
    if (grade_level_id !== undefined && grade_level_id && !TURMA_UUID_RE.test(String(grade_level_id))) {
      return res.status(400).json({ message: 'Ano/série inválido.' });
    }
    if (shift !== undefined && !VALID_SHIFTS.includes(shift)) {
      return res.status(400).json({ message: 'Turno inválido.' });
    }

    // Valores finais (o que não veio fica como está)
    const newName    = name !== undefined ? String(name).trim() : turma.name;
    const newShift   = shift ?? turma.shift;
    const newGradeId = grade_level_id || turma.grade_level_id;

    const gl = await query(`SELECT name FROM grade_levels WHERE id = $1`, [newGradeId]);
    if (!gl.rows.length) return res.status(400).json({ message: 'Ano/série inválido.' });
    // Turma que leva o ano no nome — "Alfa (2027)" — continua com ele
    const yearTag = turma.year && String(turma.full_name ?? '').endsWith(` (${turma.year})`) ? ` (${turma.year})` : '';
    const fullName = `${gl.rows[0].name} | ${newName}${yearTag}`;

    const dup = await query(
      `SELECT 1 FROM classes
       WHERE school_id = $1 AND academic_year_id = $2 AND grade_level_id = $3
         AND LOWER(TRIM(name)) = LOWER(TRIM($4)) AND shift = $5 AND active = true AND id <> $6
       LIMIT 1`,
      [turma.school_id, turma.academic_year_id, newGradeId, newName, newShift, turma.id]
    );
    if (dup.rows.length) return res.status(409).json({ message: DUPLICATE_CLASS_MESSAGE });

    await query(
      `UPDATE classes SET name = $1, shift = $2, grade_level_id = $3, full_name = $4 WHERE id = $5`,
      [newName, newShift, newGradeId, fullName, turma.id]
    );
    res.json({ message: 'Turma atualizada.' });
  } catch (err) {
    console.error('PUT /turmas/:id:', err);
    res.status(500).json({ message: 'Erro ao atualizar turma.' });
  }
});

// ── PATCH /api/turmas/:id/status ─────────────────────────────
// Desativa (arquiva) ou reativa uma turma. Nada é apagado: alunos, notas,
// chamadas, diário e expedições continuam guardados. Desativada, a turma some
// das listas e das telas de professores, alunos e responsáveis.
router.patch('/:id/status', authorize('admin', 'super_admin'), async (req: AuthRequest, res) => {
  try {
    const { role, schoolId } = req.user!;
    const id = String(req.params.id);
    if (!TURMA_UUID_RE.test(id)) return res.status(404).json({ message: 'Turma não encontrada.' });
    if (typeof req.body?.active !== 'boolean') {
      return res.status(400).json({ message: 'Informe se a turma fica ativa ou não.' });
    }
    const active = req.body.active as boolean;

    const found = await query(
      `SELECT id, school_id, academic_year_id, grade_level_id, name, shift, full_name, active
       FROM classes WHERE id = $1`,
      [id]
    );
    const turma = found.rows[0];
    if (!turma || (role !== 'super_admin' && turma.school_id !== schoolId)) {
      return res.status(404).json({ message: 'Turma não encontrada.' });
    }
    if (turma.active === active) {
      return res.json({ message: active ? 'A turma já está ativa.' : 'A turma já está desativada.' });
    }

    // Reativar não pode criar duas turmas ativas iguais
    if (active) {
      const dup = await query(
        `SELECT 1 FROM classes
         WHERE school_id = $1 AND academic_year_id = $2 AND grade_level_id = $3
           AND LOWER(TRIM(name)) = LOWER(TRIM($4)) AND shift = $5 AND active = true AND id <> $6
         LIMIT 1`,
        [turma.school_id, turma.academic_year_id, turma.grade_level_id, turma.name, turma.shift, id]
      );
      if (dup.rows.length) {
        return res.status(409).json({
          message: `Não dá para reativar ${turma.full_name}: já existe uma turma ativa com o mesmo nome, ano e turno.`,
        });
      }
    }

    await query(`UPDATE classes SET active = $1 WHERE id = $2`, [active, id]);
    res.json({ message: active ? `Turma ${turma.full_name} reativada.` : `Turma ${turma.full_name} desativada.` });
  } catch (err) {
    console.error('PATCH /turmas/:id/status:', err);
    res.status(500).json({ message: 'Erro ao alterar a situação da turma.' });
  }
});

// ── DELETE /api/turmas/:id ───────────────────────────────────
// Só para turma criada por engano: sem alunos ativos e sem nada lançado
// (notas, chamadas, diário, expedições, avaliações, posts, materiais, trilhas).
// Vínculos de configuração (disciplinas, professores, coordenação, cronograma,
// eventos e comunicados só desta turma) saem junto.
router.delete('/:id', authorize('admin', 'super_admin'), async (req: AuthRequest, res) => {
  try {
    const { role, schoolId } = req.user!;
    const id = String(req.params.id);
    if (!TURMA_UUID_RE.test(id)) return res.status(404).json({ message: 'Turma não encontrada.' });

    const found = await query(`SELECT id, school_id, full_name FROM classes WHERE id = $1`, [id]);
    const turma = found.rows[0];
    if (!turma || (role !== 'super_admin' && turma.school_id !== schoolId)) {
      return res.status(404).json({ message: 'Turma não encontrada.' });
    }

    const usage = await query(
      `SELECT
         (SELECT COUNT(*) FROM class_students WHERE class_id = $1 AND active = true)::int AS alunos,
         (SELECT COUNT(*) FROM grades WHERE class_id = $1)::int AS notas,
         (SELECT COUNT(*) FROM grade_items WHERE class_id = $1)::int AS avaliacoes,
         (SELECT COUNT(*) FROM attendance WHERE class_id = $1)::int AS chamadas,
         (SELECT COUNT(*) FROM pedagogical_diary WHERE class_id = $1)::int AS diario,
         (SELECT COUNT(*) FROM activities WHERE class_id = $1)::int AS expedicoes,
         (SELECT COUNT(*) FROM social_posts WHERE class_id = $1)::int AS posts,
         (SELECT COUNT(*) FROM materials WHERE class_id = $1)::int AS materiais,
         (SELECT COUNT(*) FROM learning_trails WHERE class_id = $1)::int AS trilhas,
         (SELECT COUNT(*) FROM ai_performance_reports WHERE class_id = $1)::int AS relatorios`,
      [id]
    );
    const u = usage.rows[0];
    const labels: [keyof typeof u, string][] = [
      ['alunos', 'aluno(s) matriculado(s)'], ['notas', 'nota(s)'], ['avaliacoes', 'avaliação(ões)'],
      ['chamadas', 'registro(s) de chamada'], ['diario', 'registro(s) no diário'],
      ['expedicoes', 'expedição(ões)'], ['posts', 'post(s) no canal'], ['materiais', 'material(is)'],
      ['trilhas', 'trilha(s)'], ['relatorios', 'relatório(s)'],
    ];
    const blockers = labels.filter(([k]) => Number(u[k]) > 0).map(([k, label]) => `${u[k]} ${label}`);
    if (blockers.length) {
      return res.status(409).json({
        message: `Não dá para excluir ${turma.full_name}: ela tem ${blockers.join(', ')}. `
          + 'Só turmas vazias (criadas por engano) podem ser excluídas. Para tirar a turma das listas e guardar o histórico, use Desativar.',
      });
    }

    await withTransaction(async (db) => {
      await db.query(`DELETE FROM class_students WHERE class_id = $1`, [id]); // só inativos sobram aqui
      await db.query(`DELETE FROM class_subjects WHERE class_id = $1`, [id]);
      await db.query(`DELETE FROM class_pedagogico WHERE class_id = $1`, [id]);
      await db.query(`DELETE FROM calendar_events WHERE class_id = $1`, [id]);
      await db.query(`DELETE FROM announcements WHERE class_id = $1`, [id]);
      await db.query(`DELETE FROM social_blacklist WHERE class_id = $1`, [id]);
      // class_teachers e schedule_slots saem em cascata
      await db.query(`DELETE FROM classes WHERE id = $1`, [id]);
    });

    res.json({ message: `Turma ${turma.full_name} excluída.` });
  } catch (err) {
    console.error('DELETE /turmas/:id:', err);
    res.status(500).json({ message: 'Erro ao excluir turma.' });
  }
});

// ── GET /api/turmas/:id ──────────────────────────────────────
router.get('/:id', async (req: AuthRequest, res) => {
  try {
    const id = String(req.params.id);
    if (!(await classAccess(req, id))) return res.status(404).json({ message: 'Turma não encontrada.' });

    const turma = await query(
      `SELECT c.id, c.name, c.full_name, c.shift,
              gl.name AS grade_level_name, gl.segment, gl.max_alternatives,
              s.name AS school_name,
              ay.id AS academic_year_id, ay.year AS academic_year
       FROM classes c
       JOIN grade_levels gl ON gl.id = c.grade_level_id
       JOIN schools s ON s.id = c.school_id
       LEFT JOIN academic_years ay ON ay.id = c.academic_year_id
       WHERE c.id = $1 AND c.active = true`,
      [id]
    );

    if (!turma.rows.length) {
      res.status(404).json({ message: 'Turma não encontrada.' });
      return;
    }

    const subjects = await query(
      `SELECT cs.id, sub.id AS subject_id, sub.name, sub.color, sub.icon,
              u.id AS teacher_id,
              u.name || CASE WHEN u.active THEN '' ELSE ' (desativado)' END AS teacher_name
       FROM class_subjects cs
       JOIN subjects sub ON sub.id = cs.subject_id
       LEFT JOIN users u ON u.id = cs.teacher_id
       WHERE cs.class_id = $1 AND sub.active = true
         ${req.user!.role === 'professor' ? 'AND cs.teacher_id = $2' : ''}
       ORDER BY sub.name`,
      req.user!.role === 'professor' ? [id, req.user!.id] : [id]
    );

    const students = await query(
      `SELECT u.id, u.name, u.email,
              sp.internal_enrollment, sp.birth_date
       FROM class_students cs
       JOIN users u ON u.id = cs.student_id
       LEFT JOIN student_profiles sp ON sp.user_id = u.id
       WHERE cs.class_id = $1 AND cs.active = true
       ORDER BY u.name`,
      [id]
    );

    res.json({
      ...turma.rows[0],
      subjects: subjects.rows,
      students: students.rows,
      studentCount: students.rows.length,
    });
  } catch (err) {
    console.error('GET /turmas/:id:', err);
    res.status(500).json({ message: 'Erro ao buscar turma.' });
  }
});

// ── GET /api/turmas/:id/alunos ───────────────────────────────
router.get('/:id/alunos', async (req: AuthRequest, res) => {
  try {
    if (!(await classAccess(req, String(req.params.id)))) return res.status(404).json({ message: 'Turma não encontrada.' });
    const result = await query(
      `SELECT u.id, u.name, u.email, u.whatsapp,
              sp.internal_enrollment, sp.birth_date,
              sp.mother_name, sp.mother_whatsapp, sp.father_name, sp.father_whatsapp
       FROM class_students cs
       JOIN users u ON u.id = cs.student_id
       LEFT JOIN student_profiles sp ON sp.user_id = u.id
       WHERE cs.class_id = $1 AND cs.active = true
       ORDER BY u.name`,
      [req.params.id]
    );
    res.json(result.rows);
  } catch (err) {
    console.error('GET /turmas/:id/alunos:', err);
    res.status(500).json({ message: 'Erro ao listar alunos.' });
  }
});

// ── GET /api/turmas/:id/chamada/historico?subject_id= ───────
// Retorna todas as datas e registros de chamada da turma (planilha completa)
// DEVE vir antes de GET /:id/chamada para não conflitar
router.get('/:id/chamada/historico', authorize('professor', 'admin', 'pedagogico', 'super_admin'), async (req: AuthRequest, res) => {
  try {
    const id = String(req.params.id);
    const { subject_id } = req.query;
    if (!(await classAccess(req, id))) return res.status(404).json({ message: 'Turma não encontrada.' });

    // Alunos ativos da turma
    const students = await query(
      `SELECT u.id, u.name
       FROM class_students cs
       JOIN users u ON u.id = cs.student_id
       WHERE cs.class_id = $1 AND cs.active = true
       ORDER BY u.name`,
      [id]
    );

    // Todas as datas de chamada registradas para a turma
    const params: unknown[] = [id];
    let subFilter = '';
    if (subject_id) { params.push(subject_id); subFilter = ` AND a.subject_id = $${params.length}`; }
    // Professor: só as disciplinas que ele leciona nesta turma
    if (req.user!.role === 'professor') {
      params.push(req.user!.id);
      subFilter += ` AND a.subject_id IN (SELECT subject_id FROM class_subjects WHERE class_id = $1 AND teacher_id = $${params.length})`;
    }

    const sessions = await query(
      `SELECT a.id AS attendance_id, to_char(a.date, 'YYYY-MM-DD') AS date, a.subject_id,
              sub.name AS subject_name, sub.color AS subject_color
       FROM attendance a
       JOIN subjects sub ON sub.id = a.subject_id
       WHERE a.class_id = $1 ${subFilter}
       ORDER BY a.date ASC, sub.name ASC`,
      params
    );

    if (!sessions.rows.length) {
      res.json({ students: students.rows, sessions: [], records: [] });
      return;
    }

    // Todos os registros de presença para essas sessões
    const sessionIds = sessions.rows.map((s: { attendance_id: string }) => s.attendance_id);
    const records = await query(
      `SELECT ar.attendance_id, ar.student_id, ar.status, ar.note
       FROM attendance_records ar
       WHERE ar.attendance_id = ANY($1::uuid[])`,
      [sessionIds]
    );

    res.json({
      students: students.rows,
      sessions: sessions.rows,
      records: records.rows,
    });
  } catch (err) {
    console.error('GET /turmas/:id/chamada/historico:', err);
    res.status(500).json({ message: 'Erro ao buscar histórico de chamadas.' });
  }
});

// ── GET /api/turmas/:id/chamada?date=YYYY-MM-DD&subject_id= ─
router.get('/:id/chamada', authorize('professor', 'admin', 'pedagogico', 'super_admin'), async (req: AuthRequest, res) => {
  try {
    const id = String(req.params.id);
    const date = (req.query.date as string) || todayBR();
    const subjectId = req.query.subject_id as string;
    if (!(await classAccess(req, id))) return res.status(404).json({ message: 'Turma não encontrada.' });
    if (subjectId && !(await teachesSubject(req, id, subjectId))) {
      return res.status(403).json({ message: 'Você não leciona esta disciplina nesta turma.' });
    }

    const att = await query(
      `SELECT a.id, to_char(a.date, 'YYYY-MM-DD') AS date, a.subject_id, sub.name AS subject_name
       FROM attendance a
       JOIN subjects sub ON sub.id = a.subject_id
       WHERE a.class_id = $1 AND a.date = $2 ${subjectId ? 'AND a.subject_id = $3' : ''}`,
      subjectId ? [id, date, subjectId] : [id, date]
    );

    // Quem está na turma hoje sempre aparece (inclusive quem entrou depois
    // da chamada salva). Quem saiu mas tem marcação naquele dia também
    // aparece, sinalizado com left_class.
    const attId = att.rows[0]?.id ?? null;
    const records = await query(
      `WITH atuais AS (
         SELECT cs.student_id FROM class_students cs
         JOIN users u ON u.id = cs.student_id AND u.deleted_at IS NULL
         WHERE cs.class_id = $1 AND cs.active = true
       ),
       marcados AS (
         SELECT student_id, status, note FROM attendance_records WHERE attendance_id = $2
       )
       SELECT u.id AS student_id, u.name AS student_name, m.status, m.note,
              (a.student_id IS NULL) AS left_class
       FROM (SELECT student_id FROM atuais UNION SELECT student_id FROM marcados) todos
       JOIN users u ON u.id = todos.student_id
       LEFT JOIN atuais a ON a.student_id = todos.student_id
       LEFT JOIN marcados m ON m.student_id = todos.student_id
       ORDER BY u.name`,
      [id, attId]
    );

    res.json({
      attendanceId: attId,
      date: att.rows[0]?.date ?? date,
      subjectId: att.rows[0]?.subject_id ?? subjectId ?? null,
      subjectName: att.rows[0]?.subject_name ?? null,
      records: records.rows,
    });
  } catch (err) {
    console.error('GET /turmas/:id/chamada:', err);
    res.status(500).json({ message: 'Erro ao buscar chamada.' });
  }
});

// ── POST /api/turmas/:id/chamada ─────────────────────────────
router.post('/:id/chamada', authorize('professor', 'admin', 'super_admin'), async (req: AuthRequest, res) => {
  try {
    const id = String(req.params.id);
    const { date, subject_id, records } = req.body;
    const teacherId = req.user!.id;
    if (!(await classAccess(req, id))) return res.status(404).json({ message: 'Turma não encontrada.' });
    if (subject_id) {
      // A disciplina precisa ser desta turma (e o professor precisa lecioná-la)
      const problem = TURMA_UUID_RE.test(String(subject_id)) ? await gradeSubjectAllowed(req, id, String(subject_id)) : 'Esta disciplina não é desta turma.';
      if (problem) return res.status(problem.startsWith('Você') ? 403 : 400).json({ message: problem });
    }
    if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      return res.status(400).json({ message: 'Data inválida.' });
    }
    const day = new Date(`${date}T12:00:00Z`);
    if (Number.isNaN(day.getTime()) || day.toISOString().slice(0, 10) !== date) {
      return res.status(400).json({ message: 'Data inválida.' });
    }
    if (date > todayBR()) {
      return res.status(400).json({ message: 'Não é possível lançar chamada em data futura.' });
    }
    // Data de antes do ano letivo da turma é ano digitado errado. Chamada que já existe continua
    // editável, e depois do fim do ano pode (a data final do cadastro é só uma previsão).
    const early = await query(
      `SELECT ay.year FROM classes c JOIN academic_years ay ON ay.id = c.academic_year_id
        WHERE c.id = $1 AND ay.year > $2::int
          AND NOT EXISTS (SELECT 1 FROM attendance a WHERE a.class_id = c.id AND a.date = $3::date AND a.subject_id::text = $4)`,
      [id, Number(date.slice(0, 4)), date, String(subject_id ?? '')]
    );
    if (early.rows.length) {
      return res.status(400).json({ message: `Confira o ano da data: esta turma é do ano letivo de ${early.rows[0].year}.` });
    }

    const STATUSES = ['presente', 'falta', 'justificada'];
    if (!date || !subject_id || !Array.isArray(records)) {
      return res.status(400).json({ message: 'Data, disciplina e alunos são obrigatórios.' });
    }
    const invalid = (records as { status?: string }[]).find(r => !STATUSES.includes(String(r.status)));
    if (invalid) return res.status(400).json({ message: `Situação inválida: ${invalid.status ?? '(vazia)'}.` });
    // Só alunos da turma (ou que já tinham marcação nessa chamada)
    const allowed = await query(
      `SELECT student_id FROM class_students WHERE class_id = $1 AND active = true
       UNION
       SELECT ar.student_id FROM attendance_records ar JOIN attendance a ON a.id = ar.attendance_id
       WHERE a.class_id = $1 AND a.subject_id = $2 AND a.date = $3`,
      [id, subject_id, date]
    );
    const allowedIds = new Set(allowed.rows.map((r: { student_id: string }) => r.student_id));
    if ((records as { student_id: string }[]).some(r => !allowedIds.has(r.student_id))) {
      return res.status(400).json({ message: 'A chamada contém aluno que não é desta turma.' });
    }

    // Tudo numa transação: ou a chamada inteira é salva, ou nada muda
    const attendanceId = await withTransaction(async (client) => {
      // Uma gravação por vez desta chamada: dois envios juntos não criam duas
      await client.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [`chamada|${id}|${subject_id}|${date}`]);
      const existing = await client.query(
        `SELECT id FROM attendance WHERE class_id = $1 AND subject_id = $2 AND date = $3`,
        [id, subject_id, date]
      );
      let attId: string;
      if (existing.rows.length) {
        attId = existing.rows[0].id;
      } else {
        const ins = await client.query(
          `INSERT INTO attendance (class_id, subject_id, teacher_id, date)
           VALUES ($1, $2, $3, $4) RETURNING id`,
          [id, subject_id, teacherId, date]
        );
        attId = ins.rows[0].id;
      }
      for (const rec of records as { student_id: string; status: string; note?: string }[]) {
        await client.query(
          `INSERT INTO attendance_records (attendance_id, student_id, status, note)
           VALUES ($1, $2, $3, $4)
           ON CONFLICT (attendance_id, student_id)
           DO UPDATE SET status = EXCLUDED.status, note = EXCLUDED.note`,
          [attId, rec.student_id, rec.status, rec.note || null]
        );
      }
      return attId;
    });

    res.json({ message: 'Chamada salva com sucesso.', attendanceId });
  } catch (err) {
    console.error('POST /turmas/:id/chamada:', err);
    res.status(500).json({ message: 'Erro ao salvar chamada.' });
  }
});

// ── DELETE /api/turmas/:id/chamada?date=&subject_id= ─────────
// Chamada lançada por engano (dia errado, feriado): apaga com todas as marcações.
router.delete('/:id/chamada', authorize('professor', 'admin', 'super_admin'), async (req: AuthRequest, res) => {
  try {
    const id = String(req.params.id);
    const date = String(req.query.date ?? ''), subjectId = String(req.query.subject_id ?? '');
    if (!(await classAccess(req, id))) return res.status(404).json({ message: 'Turma não encontrada.' });
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date))) return res.status(400).json({ message: 'Data inválida.' });
    const problem = TURMA_UUID_RE.test(subjectId) ? await gradeSubjectAllowed(req, id, subjectId) : 'Esta disciplina não é desta turma.';
    if (problem) return res.status(problem.startsWith('Você') ? 403 : 400).json({ message: problem });
    const gone = await query(
      `DELETE FROM attendance WHERE class_id = $1 AND subject_id = $2 AND date = $3 RETURNING id`,
      [id, subjectId, date]
    );
    if (!gone.rows.length) return res.status(404).json({ message: 'Não há chamada salva neste dia.' });
    res.json({ message: 'Chamada apagada.' });
  } catch (err) {
    console.error('DELETE /turmas/:id/chamada:', err);
    res.status(500).json({ message: 'Erro ao apagar chamada.' });
  }
});

// ── GET /api/turmas/:id/notas?bimester=&subject_id= ─────────
router.get('/:id/notas', authorize('professor', 'admin', 'pedagogico', 'super_admin'), async (req: AuthRequest, res) => {
  try {
    const id = String(req.params.id);
    const { role, id: userId } = req.user!;
    const { bimester, subject_id } = req.query;
    if (!(await classAccess(req, id))) return res.status(404).json({ message: 'Turma não encontrada.' });

    let sql = `
      SELECT g.student_id, u.name AS student_name,
             g.subject_id, sub.name AS subject_name,
             g.bimester, g.score, g.recovery_score, g.final_score
      FROM grades g
      JOIN users u ON u.id = g.student_id AND u.deleted_at IS NULL
      JOIN subjects sub ON sub.id = g.subject_id
      WHERE g.class_id = $1`;
    const params: unknown[] = [id];

    // Professor só vê notas das disciplinas que ministra nessa turma
    if (role === 'professor') {
      params.push(userId);
      sql += ` AND g.subject_id IN (
        SELECT subject_id FROM class_subjects WHERE class_id = $1 AND teacher_id = $${params.length}
      )`;
    }

    if (bimester) { params.push(bimester); sql += ` AND g.bimester = $${params.length}`; }
    if (subject_id) { params.push(subject_id); sql += ` AND g.subject_id = $${params.length}`; }
    sql += ' ORDER BY u.name, g.bimester';

    const result = await query(sql, params);
    res.json(result.rows);
  } catch (err) {
    console.error('GET /turmas/:id/notas:', err);
    res.status(500).json({ message: 'Erro ao buscar notas.' });
  }
});

// ── Avaliações (grade items) ─────────────────────────────────
// A nota do bimestre é a soma dos pontos das avaliações (máx. 100 por
// turma + disciplina + bimestre). Toda mudança atualiza o boletim.
const BIMESTER_MAX_POINTS = 100;

/** A disciplina é desta turma (e do professor, se for professor)? */
async function gradeSubjectAllowed(req: AuthRequest, classId: string, subjectId: string): Promise<string | null> {
  const cs = await query(`SELECT 1 FROM class_subjects WHERE class_id = $1 AND subject_id = $2`, [classId, subjectId]);
  if (!cs.rows.length) return 'Esta disciplina não é desta turma.';
  if (!(await teachesSubject(req, classId, subjectId))) return 'Você não leciona esta disciplina nesta turma.';
  return null;
}

/** Busca a avaliação garantindo que é desta turma e que o usuário pode mexer nela. */
type GradeItemRow = {
  id: string; class_id: string; subject_id: string; bimester: number; item_type: string;
  max_score: number; max_coins: number; name: string; activity_id: string | null;
};
async function loadGradeItem(
  req: AuthRequest, classId: string, itemId: string
): Promise<{ error: string; status: number } | { item: GradeItemRow }> {
  const r = await query(
    `SELECT id, class_id, subject_id, bimester, item_type, max_score, max_coins, name, activity_id
     FROM grade_items WHERE id = $1 AND class_id = $2`,
    [itemId, classId]
  );
  const item = r.rows[0];
  if (!item) return { error: 'Avaliação não encontrada.', status: 404 };
  const denied = await gradeSubjectAllowed(req, classId, item.subject_id);
  if (denied) return { error: denied, status: 403 };
  return { item: item as GradeItemRow };
}

/** Soma dos valores das avaliações do bimestre (sem contar `exceptId`). */
async function bimesterPoints(classId: string, subjectId: string, bimester: number, exceptId?: string): Promise<number> {
  const r = await query(
    `SELECT COALESCE(SUM(max_score), 0)::float8 AS total FROM grade_items
     WHERE class_id = $1 AND subject_id = $2 AND bimester = $3 AND ($4::uuid IS NULL OR id <> $4::uuid)`,
    [classId, subjectId, bimester, exceptId ?? null]
  );
  return Number(r.rows[0].total);
}

function validateItemFields(b: { name?: unknown; max_score?: unknown; max_coins?: unknown; item_type?: unknown; activity_id?: unknown }): string | null {
  if (!String(b.name ?? '').trim()) return 'Dê um nome à avaliação.';
  if (String(b.name).trim().length > 200) return 'O nome da avaliação pode ter no máximo 200 caracteres.';
  const max = Number(b.max_score);
  if (!Number.isFinite(max) || max <= 0 || max > BIMESTER_MAX_POINTS) return `O valor da avaliação deve ser entre 0 e ${BIMESTER_MAX_POINTS} pontos.`;
  const coins = Number(b.max_coins ?? 0);
  if (!Number.isInteger(coins) || coins < 0 || coins > 9999) return 'Use um número inteiro de moedas (0 a 9999).';
  const type = b.item_type ?? 'sala';
  if (type !== 'sala' && type !== 'expedicao') return 'Tipo de avaliação inválido.';
  if (type === 'expedicao' && !b.activity_id) return 'Escolha a expedição desta avaliação.';
  return null;
}

// ── GET /api/turmas/:id/grade-items?subject_id=&bimester= ───
router.get('/:id/grade-items', authorize('professor', 'admin', 'pedagogico', 'super_admin'), async (req: AuthRequest, res) => {
  try {
    const id = String(req.params.id);
    if (!(await classAccess(req, id))) return res.status(404).json({ message: 'Turma não encontrada.' });
    const { subject_id, bimester } = req.query;
    const params: unknown[] = [id];
    let filters = '';
    if (subject_id) {
      if (!(await teachesSubject(req, id, String(subject_id)))) {
        return res.status(403).json({ message: 'Você não leciona esta disciplina nesta turma.' });
      }
      params.push(subject_id); filters += ` AND gi.subject_id = $${params.length}`;
    } else if (req.user!.role === 'professor') {
      params.push(req.user!.id);
      filters += ` AND gi.subject_id IN (SELECT subject_id FROM class_subjects WHERE class_id = $1 AND teacher_id = $${params.length})`;
    }
    if (bimester) { params.push(bimester); filters += ` AND gi.bimester = $${params.length}`; }

    const items = await query(
      `SELECT gi.id, gi.item_type, gi.name, to_char(gi.date, 'YYYY-MM-DD') AS date, gi.content,
              gi.max_score, gi.max_coins, gi.bimester,
              gi.subject_id, gi.activity_id,
              sub.name AS subject_name, sub.color AS subject_color,
              a.title AS activity_title, a.max_score AS activity_max_score,
              (SELECT COUNT(*)::int FROM activity_results ar WHERE ar.activity_id = gi.activity_id
                AND ar.status IN ('completed', 'late')) AS completed_count
       FROM grade_items gi
       JOIN subjects sub ON sub.id = gi.subject_id
       LEFT JOIN activities a ON a.id = gi.activity_id
       WHERE gi.class_id = $1 ${filters}
       ORDER BY gi.bimester, gi.date NULLS LAST, gi.created_at`,
      params
    );

    if (!items.rows.length) { res.json({ items: [], scores: [], autoScores: [] }); return; }

    const itemIds = items.rows.map((r: { id: string }) => r.id);
    const scores = await query(
      `SELECT gis.item_id, gis.student_id, u.name AS student_name, gis.score
       FROM grade_item_scores gis
       JOIN users u ON u.id = gis.student_id AND u.deleted_at IS NULL
       WHERE gis.item_id = ANY($1::uuid[])`,
      [itemIds]
    );

    const autoScores: unknown[] = [];
    for (const it of items.rows as { id: string; activity_id: string | null }[]) {
      if (!it.activity_id) continue;
      const r2 = await query(
        `SELECT $1::uuid AS item_id, ar.student_id, u.name AS student_name,
                ar.final_score AS score, ar.status AS activity_status, ar.finished_at
         FROM activity_results ar
         JOIN users u ON u.id = ar.student_id AND u.deleted_at IS NULL
         WHERE ar.activity_id = $2
         ORDER BY u.name`,
        [it.id, it.activity_id]
      );
      autoScores.push(...r2.rows);
    }

    res.json({ items: items.rows, scores: scores.rows, autoScores });
  } catch (err) {
    console.error('GET /turmas/:id/grade-items:', err);
    res.status(500).json({ message: 'Erro ao buscar avaliações.' });
  }
});

// ── GET /api/turmas/:id/activities-for-grading ───────────────
// Retorna expedições da turma para vincular a avaliações
router.get('/:id/activities-for-grading', authorize('professor', 'admin', 'super_admin'), async (req: AuthRequest, res) => {
  try {
    const id = String(req.params.id);
    if (!(await classAccess(req, id))) return res.status(404).json({ message: 'Turma não encontrada.' });
    const { subject_id } = req.query;
    const params: unknown[] = [id];
    let subFilter = '';
    if (subject_id) { params.push(subject_id); subFilter = ` AND a.subject_id = $${params.length}`; }

    const result = await query(
      `SELECT a.id, a.title, a.activity_type, a.bimester, a.max_score, a.published,
              sub.name AS subject_name, sub.color AS subject_color,
              COUNT(DISTINCT aq.id)::int AS question_count,
              COUNT(DISTINCT ar.id) FILTER (WHERE ar.status IN ('completed', 'late'))::int AS completed_count
       FROM activities a
       JOIN subjects sub ON sub.id = a.subject_id
       LEFT JOIN activity_questions aq ON aq.activity_id = a.id
       LEFT JOIN activity_results ar ON ar.activity_id = a.id
       WHERE a.class_id = $1 ${subFilter}
       GROUP BY a.id, sub.name, sub.color
       ORDER BY a.created_at DESC`,
      params
    );
    res.json(result.rows);
  } catch (err) {
    console.error('GET /turmas/:id/activities-for-grading:', err);
    res.status(500).json({ message: 'Erro ao buscar expedições.' });
  }
});

// ── POST /api/turmas/:id/grade-items ─────────────────────────
router.post('/:id/grade-items', authorize('professor', 'admin', 'super_admin'), async (req: AuthRequest, res) => {
  try {
    const id = String(req.params.id);
    if (!(await classAccess(req, id))) return res.status(404).json({ message: 'Turma não encontrada.' });
    const { subject_id, bimester, item_type, name, date, content, max_score, max_coins, activity_id } = req.body;
    const bim = Number(bimester);
    if (!subject_id || ![1, 2, 3, 4].includes(bim)) {
      return res.status(400).json({ message: 'Disciplina e bimestre (1 a 4) são obrigatórios.' });
    }
    const invalid = validateItemFields(req.body);
    if (invalid) return res.status(400).json({ message: invalid });
    const denied = await gradeSubjectAllowed(req, id, subject_id);
    if (denied) return res.status(403).json({ message: denied });
    if ((item_type ?? 'sala') === 'expedicao') {
      const act = await query(`SELECT 1 FROM activities WHERE id = $1 AND class_id = $2`, [activity_id, id]);
      if (!act.rows.length) return res.status(400).json({ message: 'Expedição não encontrada nesta turma.' });
    }

    const used = await bimesterPoints(id, subject_id, bim);
    if (used + Number(max_score) > BIMESTER_MAX_POINTS) {
      return res.status(400).json({
        message: `A soma das avaliações do ${bim}º bimestre passaria de ${BIMESTER_MAX_POINTS} pontos (já usados: ${used}; disponíveis: ${BIMESTER_MAX_POINTS - used}).`,
      });
    }

    const result = await query(
      `INSERT INTO grade_items (class_id, subject_id, bimester, academic_year_id, item_type, name, date, content, max_score, max_coins, activity_id, created_by)
       VALUES ($1,$2,$3,(SELECT academic_year_id FROM classes WHERE id = $1),$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
      [id, subject_id, bim, item_type || 'sala', String(name).trim(), date || null, content || null,
       Number(max_score), Number(max_coins ?? 0), item_type === 'expedicao' ? activity_id : null, req.user!.id]
    );
    await syncBimesterGrades(id, subject_id, bim); // expedição já respondida entra na hora
    res.status(201).json({ id: result.rows[0].id });
  } catch (err) {
    console.error('POST /turmas/:id/grade-items:', err);
    res.status(500).json({ message: 'Erro ao criar avaliação.' });
  }
});

// ── PUT /api/turmas/:id/grade-items/:itemId ──────────────────
router.put('/:id/grade-items/:itemId', authorize('professor', 'admin', 'super_admin'), async (req: AuthRequest, res) => {
  try {
    const id = String(req.params.id);
    if (!(await classAccess(req, id))) return res.status(404).json({ message: 'Turma não encontrada.' });
    const found = await loadGradeItem(req, id, String(req.params.itemId));
    if ('error' in found) return res.status(found.status).json({ message: found.error });
    const item = found.item;

    const { name, date, content, max_score, max_coins, item_type, activity_id } = req.body;
    const invalid = validateItemFields(req.body);
    if (invalid) return res.status(400).json({ message: invalid });
    if (item_type === 'expedicao') {
      const act = await query(`SELECT 1 FROM activities WHERE id = $1 AND class_id = $2`, [activity_id, id]);
      if (!act.rows.length) return res.status(400).json({ message: 'Expedição não encontrada nesta turma.' });
    }

    const used = await bimesterPoints(id, item.subject_id, item.bimester, item.id);
    if (used + Number(max_score) > BIMESTER_MAX_POINTS) {
      return res.status(400).json({
        message: `A soma das avaliações do ${item.bimester}º bimestre passaria de ${BIMESTER_MAX_POINTS} pontos (as outras já usam ${used}; máximo para esta: ${BIMESTER_MAX_POINTS - used}).`,
      });
    }
    const top = await query(`SELECT COALESCE(MAX(score), 0)::float8 AS top FROM grade_item_scores WHERE item_id = $1`, [item.id]);
    if (Number(max_score) < Number(top.rows[0].top)) {
      return res.status(400).json({ message: `Já há nota ${top.rows[0].top} lançada nesta avaliação; o valor não pode ficar menor que isso.` });
    }

    await query(
      `UPDATE grade_items SET name=$1, date=$2, content=$3, max_score=$4, max_coins=$5, item_type=$6, activity_id=$7, updated_at=NOW()
       WHERE id=$8 AND class_id=$9`,
      [String(name).trim(), date || null, content || null, Number(max_score), Number(max_coins ?? 0),
       item_type || 'sala', item_type === 'expedicao' ? activity_id : null, item.id, id]
    );
    await syncBimesterGrades(id, item.subject_id, item.bimester);
    res.json({ message: 'Avaliação atualizada.' });
  } catch (err) {
    console.error('PUT /turmas/:id/grade-items/:itemId:', err);
    res.status(500).json({ message: 'Erro ao atualizar avaliação.' });
  }
});

// ── DELETE /api/turmas/:id/grade-items/:itemId ───────────────
router.delete('/:id/grade-items/:itemId', authorize('professor', 'admin', 'super_admin'), async (req: AuthRequest, res) => {
  try {
    const id = String(req.params.id);
    if (!(await classAccess(req, id))) return res.status(404).json({ message: 'Turma não encontrada.' });
    const found = await loadGradeItem(req, id, String(req.params.itemId));
    if ('error' in found) return res.status(found.status).json({ message: found.error });
    await query(`DELETE FROM grade_items WHERE id=$1 AND class_id=$2`, [found.item.id, id]);
    await syncBimesterGrades(id, found.item.subject_id, found.item.bimester);
    res.json({ message: 'Avaliação removida.' });
  } catch (err) {
    console.error('DELETE /turmas/:id/grade-items/:itemId:', err);
    res.status(500).json({ message: 'Erro ao remover avaliação.' });
  }
});

// ── POST /api/turmas/:id/grade-items/:itemId/scores ──────────
router.post('/:id/grade-items/:itemId/scores', authorize('professor', 'admin', 'super_admin'), async (req: AuthRequest, res) => {
  try {
    const id = String(req.params.id);
    if (!(await classAccess(req, id))) return res.status(404).json({ message: 'Turma não encontrada.' });
    const found = await loadGradeItem(req, id, String(req.params.itemId));
    if ('error' in found) return res.status(found.status).json({ message: found.error });
    const item = found.item;
    if (item.item_type !== 'sala') {
      return res.status(400).json({ message: 'A nota de expedição vem da atividade online; não é lançada à mão.' });
    }

    const scores = req.body?.scores as { student_id: string; score: number | null }[];
    if (!Array.isArray(scores)) return res.status(400).json({ message: 'Notas não informadas.' });
    for (const s of scores) {
      if (s.score == null) continue;
      const v = Number(s.score);
      if (!Number.isFinite(v) || v < 0 || v > Number(item.max_score)) {
        return res.status(400).json({ message: `Nota inválida (${s.score}): deve ser entre 0 e ${item.max_score}.` });
      }
    }
    const inClass = await query(
      `SELECT student_id FROM class_students WHERE class_id = $1 AND active = true
       UNION SELECT student_id FROM grade_item_scores WHERE item_id = $2`,
      [id, item.id]
    );
    const allowed = new Set(inClass.rows.map((r: { student_id: string }) => r.student_id));
    if (scores.some(s => !allowed.has(s.student_id))) {
      return res.status(400).json({ message: 'Há aluno que não é desta turma.' });
    }

    await withTransaction(async (client) => {
      for (const s of scores) {
        await client.query(
          `INSERT INTO grade_item_scores (item_id, student_id, score)
           VALUES ($1,$2,$3)
           ON CONFLICT (item_id, student_id) DO UPDATE SET score = EXCLUDED.score, updated_at = now()`,
          [item.id, s.student_id, s.score == null ? null : Number(s.score)]
        );
      }
    });

    // Moedas proporcionais à nota — paga só a diferença do que já foi pago
    // por esta avaliação (salvar de novo não paga em dobro).
    if (Number(item.max_coins) > 0) {
      for (const s of scores) {
        if (s.score == null) continue;
        const due = Math.round((Number(s.score) / Number(item.max_score)) * Number(item.max_coins));
        const paid = await query(
          `SELECT COALESCE(SUM(amount), 0)::int AS paid FROM coin_transactions
           WHERE user_id = $1 AND reason = 'grade' AND reference_id = $2`,
          [s.student_id, item.id]
        );
        const diff = due - Number(paid.rows[0].paid);
        if (diff > 0) await awardCoins(s.student_id, diff, 'grade', item.id, `Nota em ${item.name}`);
      }
    }

    await syncBimesterGrades(id, item.subject_id, item.bimester);
    res.json({ message: 'Notas salvas.' });
  } catch (err) {
    console.error('POST /turmas/:id/grade-items/:itemId/scores:', err);
    res.status(500).json({ message: 'Erro ao salvar notas.' });
  }
});

// ── Aluno ↔ turma (só dentro da mesma unidade) ──────────────
async function findClassAndStudent(req: AuthRequest, studentId: string) {
  const { role, schoolId } = req.user!;
  const cls = await query(`SELECT id, school_id FROM classes WHERE id = $1 AND active = true`, [req.params.id]);
  const turma = cls.rows[0];
  if (!turma || (role !== 'super_admin' && turma.school_id !== schoolId)) return { error: 'Turma não encontrada.' };
  const st = await query(
    `SELECT id FROM users WHERE id = $1 AND role = 'aluno' AND school_id = $2 AND deleted_at IS NULL`,
    [studentId, turma.school_id]
  );
  if (!st.rows.length) return { error: 'Aluno não encontrado nesta unidade.' };
  return { classId: turma.id as string };
}

// ── POST /api/turmas/:id/add-aluno — matrícula na turma ──────
router.post('/:id/add-aluno', authorize('admin', 'super_admin'), async (req: AuthRequest, res) => {
  try {
    const { user_id } = req.body;
    const found = await findClassAndStudent(req, user_id);
    if ('error' in found) return res.status(404).json({ message: found.error });
    // Recoloca quem já tinha saído da turma (o vínculo antigo é reativado)
    await query(
      `INSERT INTO class_students (class_id, student_id, active) VALUES ($1, $2, true)
       ON CONFLICT (class_id, student_id) DO UPDATE SET active = true`,
      [found.classId, user_id]
    );
    res.status(201).json({ message: 'Aluno matriculado.' });
  } catch (err) {
    console.error('POST /turmas/:id/add-aluno:', err);
    res.status(500).json({ message: 'Erro ao matricular aluno.' });
  }
});

// ── POST /api/turmas/:id/remove-aluno — tirar da turma ───────
// Não apaga nada: o vínculo fica inativo (chamadas e notas ficam guardadas).
router.post('/:id/remove-aluno', authorize('admin', 'super_admin'), async (req: AuthRequest, res) => {
  try {
    const { user_id } = req.body;
    const found = await findClassAndStudent(req, user_id);
    if ('error' in found) return res.status(404).json({ message: found.error });
    await query(
      `UPDATE class_students SET active = false WHERE class_id = $1 AND student_id = $2`,
      [found.classId, user_id]
    );
    res.json({ message: 'Aluno retirado da turma.' });
  } catch (err) {
    console.error('POST /turmas/:id/remove-aluno:', err);
    res.status(500).json({ message: 'Erro ao retirar aluno da turma.' });
  }
});

// ── POST /api/turmas/:id/add-pedagogico ──────────────────────
router.post('/:id/add-pedagogico', authorize('admin', 'super_admin'), async (req: AuthRequest, res) => {
  try {
    const { user_id } = req.body;
    // Turma e coordenador precisam ser da mesma unidade (e da unidade do admin)
    const access = await classAccess(req, String(req.params.id));
    if (!access) return res.status(404).json({ message: 'Turma não encontrada.' });
    if (!TURMA_UUID_RE.test(String(user_id ?? ''))) return res.status(400).json({ message: 'Coordenador inválido.' });
    const ped = await query(
      `SELECT 1 FROM users WHERE id = $1 AND role = 'pedagogico' AND school_id = $2 AND deleted_at IS NULL`,
      [user_id, access.schoolId]
    );
    if (!ped.rows.length) return res.status(404).json({ message: 'Coordenador não encontrado nesta unidade.' });
    await query(
      `INSERT INTO class_pedagogico (class_id, pedagogico_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
      [req.params.id, user_id]
    );
    res.status(201).json({ message: 'Pedagógico vinculado.' });
  } catch (err) {
    console.error('POST /turmas/:id/add-pedagogico:', err);
    res.status(500).json({ message: 'Erro ao vincular pedagógico.' });
  }
});
router.post('/:id/add-subjects', authorize('admin', 'super_admin'), async (req: AuthRequest, res) => {
  try {
    const classId = String(req.params.id);
    const { subject_ids } = req.body as { subject_ids: string[] };
    if (!Array.isArray(subject_ids) || subject_ids.length === 0) {
      return res.status(400).json({ message: 'Nenhuma disciplina informada.' });
    }
    const access = await classAccess(req, classId);
    if (!access) return res.status(404).json({ message: 'Turma não encontrada.' });
    // Só disciplinas ativas da mesma unidade da turma
    const ids = [...new Set(subject_ids.map(String))];
    if (ids.some((s) => !TURMA_UUID_RE.test(s))) return res.status(400).json({ message: 'Disciplina inválida.' });
    const valid = await query(
      `SELECT id FROM subjects WHERE id = ANY($1::uuid[]) AND school_id = $2 AND active = true`,
      [ids, access.schoolId]
    );
    if (valid.rows.length !== ids.length) {
      return res.status(400).json({ message: 'Alguma disciplina não existe nesta unidade.' });
    }
    for (const sid of ids) {
      await query(
        `INSERT INTO class_subjects (class_id, subject_id)
         SELECT $1, $2
         WHERE NOT EXISTS (
           SELECT 1 FROM class_subjects WHERE class_id = $1 AND subject_id = $2
         )`,
        [classId, sid]
      );
    }
    res.status(201).json({ message: 'Disciplinas vinculadas.' });
  } catch (err) {
    console.error('POST /turmas/:id/add-subjects:', err);
    res.status(500).json({ message: 'Erro ao vincular disciplinas.' });
  }
});

// ── Disciplinas e professores da turma (direção) ─────────────
/** O que já foi lançado na disciplina desta turma (com lançamentos, ela não pode sair). */
async function subjectUsage(classId: string): Promise<Map<string, string[]>> {
  const r = await query(
    `SELECT subject_id, tipo, COUNT(*)::int AS n FROM (
       SELECT subject_id, 'nota(s)' AS tipo FROM grades WHERE class_id = $1
       UNION ALL SELECT subject_id, 'avaliação(ões)' FROM grade_items WHERE class_id = $1
       UNION ALL SELECT subject_id, 'chamada(s)' FROM attendance WHERE class_id = $1
       UNION ALL SELECT subject_id, 'registro(s) no diário' FROM pedagogical_diary WHERE class_id = $1
       UNION ALL SELECT subject_id, 'expedição(ões)' FROM activities WHERE class_id = $1
       UNION ALL SELECT subject_id, 'material(is)' FROM materials WHERE class_id = $1
       UNION ALL SELECT subject_id, 'trilha(s)' FROM learning_trails WHERE class_id = $1
       UNION ALL SELECT subject_id, 'prova(s)' FROM school_exams WHERE class_id = $1
     ) u GROUP BY subject_id, tipo ORDER BY tipo`,
    [classId]
  );
  const map = new Map<string, string[]>();
  for (const row of r.rows) map.set(row.subject_id, [...(map.get(row.subject_id) ?? []), `${row.n} ${row.tipo}`]);
  return map;
}

// GET /api/turmas/:id/disciplinas — disciplinas (com professor), e o que dá para escolher
router.get('/:id/disciplinas', authorize('admin', 'super_admin'), async (req: AuthRequest, res) => {
  try {
    const classId = String(req.params.id);
    const access = await classAccess(req, classId);
    if (!access) return res.status(404).json({ message: 'Turma não encontrada.' });
    const [subjects, teachers, available, usage] = await Promise.all([
      query(
        `SELECT DISTINCT ON (sub.name, sub.id) sub.id AS subject_id, sub.name, sub.icon, sub.color, sub.active,
                u.id AS teacher_id, u.name AS teacher_name,
                (SELECT COUNT(*)::int FROM schedule_slots ss WHERE ss.class_id = cs.class_id AND ss.subject_id = sub.id) AS slots
         FROM class_subjects cs
         JOIN subjects sub ON sub.id = cs.subject_id
         LEFT JOIN users u ON u.id = cs.teacher_id AND u.deleted_at IS NULL
         WHERE cs.class_id = $1
         ORDER BY sub.name, sub.id, u.name NULLS LAST`,
        [classId]
      ),
      query(
        `SELECT id, name FROM users
         WHERE school_id = $1 AND role = 'professor' AND active = true AND deleted_at IS NULL ORDER BY name`,
        [access.schoolId]
      ),
      query(
        `SELECT id, name, icon FROM subjects s
         WHERE school_id = $1 AND active = true
           AND NOT EXISTS (SELECT 1 FROM class_subjects cs WHERE cs.class_id = $2 AND cs.subject_id = s.id)
         ORDER BY name`,
        [access.schoolId, classId]
      ),
      subjectUsage(classId),
    ]);
    res.json({
      subjects: subjects.rows.map((s) => ({ ...s, usage: usage.get(s.subject_id) ?? [] })),
      teachers: teachers.rows,
      available: available.rows,
    });
  } catch (err) {
    console.error('GET /turmas/:id/disciplinas:', err);
    res.status(500).json({ message: 'Erro ao buscar as disciplinas da turma.' });
  }
});

// PUT /api/turmas/:id/disciplinas/:subjectId — define, troca ou tira (teacher_id: null) o professor
router.put('/:id/disciplinas/:subjectId', authorize('admin', 'super_admin'), async (req: AuthRequest, res) => {
  try {
    const classId = String(req.params.id), subjectId = String(req.params.subjectId);
    const access = await classAccess(req, classId);
    if (!access) return res.status(404).json({ message: 'Turma não encontrada.' });
    const teacherId = req.body?.teacher_id;
    if (teacherId !== null && !TURMA_UUID_RE.test(String(teacherId ?? ''))) {
      return res.status(400).json({ message: 'Escolha o professor.' });
    }
    if (teacherId) {
      const prof = await query(
        `SELECT 1 FROM users WHERE id = $1 AND role = 'professor' AND school_id = $2 AND active = true AND deleted_at IS NULL`,
        [teacherId, access.schoolId]
      );
      if (!prof.rows.length) return res.status(404).json({ message: 'Professor não encontrado nesta unidade.' });
    }
    const found = TURMA_UUID_RE.test(subjectId)
      && await withTransaction((db) => setSubjectTeacher(db, classId, subjectId, teacherId));
    if (!found) return res.status(404).json({ message: 'A turma não tem esta disciplina.' });
    res.json({ message: teacherId ? 'Professor definido.' : 'Disciplina sem professor.' });
  } catch (err) {
    console.error('PUT /turmas/:id/disciplinas/:subjectId:', err);
    res.status(500).json({ message: 'Erro ao definir o professor.' });
  }
});

// DELETE /api/turmas/:id/disciplinas/:subjectId — tira a disciplina (só sem nada lançado)
router.delete('/:id/disciplinas/:subjectId', authorize('admin', 'super_admin'), async (req: AuthRequest, res) => {
  try {
    const classId = String(req.params.id), subjectId = String(req.params.subjectId);
    if (!(await classAccess(req, classId))) return res.status(404).json({ message: 'Turma não encontrada.' });
    const used = (await subjectUsage(classId)).get(subjectId);
    if (used) return res.status(409).json({ message: `Não dá para tirar esta disciplina da turma: ela já tem ${used.join(', ')}.` });
    const removed = TURMA_UUID_RE.test(subjectId) && await withTransaction(async (db) => {
      const gone = await db.query(
        `DELETE FROM class_subjects WHERE class_id = $1 AND subject_id = $2 RETURNING teacher_id`, [classId, subjectId]
      );
      if (!gone.rows.length) return false;
      await db.query(`DELETE FROM schedule_slots WHERE class_id = $1 AND subject_id = $2`, [classId, subjectId]);
      await unlinkIdleTeachers(db, classId, gone.rows.map((r) => r.teacher_id));
      return true;
    });
    if (!removed) return res.status(404).json({ message: 'A turma não tem esta disciplina.' });
    res.json({ message: 'Disciplina retirada da turma.' });
  } catch (err) {
    console.error('DELETE /turmas/:id/disciplinas/:subjectId:', err);
    res.status(500).json({ message: 'Erro ao tirar a disciplina.' });
  }
});

// ── POST /api/turmas/:id/add-professor ───────────────────────
// Vincula professor à turma, só nas disciplinas que a turma já tem.
// Responde o que ficou vinculado e o que não pôde ser (e por quê).
router.post('/:id/add-professor', authorize('admin', 'super_admin'), async (req: AuthRequest, res) => {
  try {
    const { role, schoolId } = req.user!;
    const classId = String(req.params.id);
    const { user_id, subject_ids } = req.body as { user_id: string; subject_ids?: string[] };

    const cls = await query(`SELECT id, school_id, full_name FROM classes WHERE id = $1 AND active = true`, [classId]);
    const turma = cls.rows[0];
    if (!turma || (role !== 'super_admin' && turma.school_id !== schoolId)) {
      return res.status(404).json({ message: 'Turma não encontrada.' });
    }
    const prof = await query(
      `SELECT id FROM users WHERE id = $1 AND role = 'professor' AND school_id = $2 AND deleted_at IS NULL`,
      [user_id, turma.school_id]
    );
    if (!prof.rows.length) return res.status(404).json({ message: 'Professor não encontrado nesta unidade.' });

    const result = await linkTeacherToClass(classId, user_id, Array.isArray(subject_ids) ? subject_ids : []);
    res.status(201).json({ ...result, issues: describeLinkIssues(turma.full_name, result) });
  } catch (err) {
    console.error('POST /turmas/:id/add-professor:', err);
    res.status(500).json({ message: 'Erro ao vincular professor.' });
  }
});

export default router;
