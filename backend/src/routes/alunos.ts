import { Router } from 'express';
import bcrypt from 'bcrypt';
import { query, withTransaction } from '../config/database';
import { authenticate, authorize, AuthRequest, forgetUserStatus } from '../middleware/auth';
import { duplicateUserMessage, initialPassword, PROFILE_PREFIX, withProfileCode } from '../utils/profileCode';
import { generateTempPassword } from '../utils/passwords';
import { contactProblem } from '../utils/contact';
import { canViewStudent, currentClassesSql, parentChildIds } from '../utils/access';
import { pickStudentYear, studentGradesSql, studentYears } from '../utils/studentYear';

const router = Router();
router.use(authenticate);

// ── Helpers ──────────────────────────────────────────────────

/**
 * Data de nascimento: aceita AAAA-MM-DD ou DD/MM/AAAA e só datas que existem
 * (31/02 não). Vazio → null. Inválida → { error }.
 */
function parseBirthDate(raw: unknown): { value: string | null } | { error: string } {
  const v = raw == null ? '' : String(raw).trim();
  if (!v) return { value: null };
  let y: number, m: number, d: number;
  let iso = v.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (iso) { y = +iso[1]; m = +iso[2]; d = +iso[3]; }
  else {
    const br = v.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
    if (!br) return { error: `data_nascimento inválida: ${v} (use DD/MM/AAAA)` };
    d = +br[1]; m = +br[2]; y = +br[3];
  }
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) {
    return { error: `data_nascimento inválida: ${v} (essa data não existe)` };
  }
  if (y < 1900 || dt.getTime() > Date.now()) return { error: `data_nascimento inválida: ${v}` };
  return { value: `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}` };
}

const digitsOf = (v: unknown) => String(v ?? '').replace(/\D/g, '');
/** Vazio passa: quem chama decide se é obrigatório. */
function cpfProblem(v: unknown): string | null {
  if (!String(v ?? '').trim() || digitsOf(v).length === 11) return null;
  return 'CPF inválido: use os 11 números (se começa com zero, a planilha pode ter apagado o zero).';
}

// Campos da ficha: nome na tela e tamanho da coluna em schema.sql
const PROFILE_FIELDS: Record<string, [string, number]> = {
  rg: ['RG', 20], address: ['endereço', 500], address_number: ['número do endereço', 20], address_complement: ['complemento', 100],
  neighborhood: ['bairro', 100], city: ['cidade', 100], state: ['UF', 2], zip_code: ['CEP', 10],
  internal_enrollment: ['matrícula interna', 50], sere_enrollment: ['matrícula SERE', 50],
  mother_name: ['nome da mãe', 255], mother_email: ['e-mail da mãe', 255], mother_whatsapp: ['WhatsApp da mãe', 20],
  father_name: ['nome do pai', 255], father_email: ['e-mail do pai', 255], father_whatsapp: ['WhatsApp do pai', 20],
  student_email: ['e-mail pessoal do aluno', 255], student_whatsapp: ['WhatsApp do aluno', 20],
};
/** CPF e tamanho dos campos da ficha: mensagem clara em vez de erro 500. */
function profileProblem(b: Record<string, unknown>): string | null {
  for (const [field, [label, max]] of Object.entries(PROFILE_FIELDS)) {
    if (String(b[field] ?? '').trim().length > max) return `Campo muito longo: ${label} (máximo de ${max} caracteres).`;
  }
  return cpfProblem(b.cpf);
}

const normEmail = (v: unknown) => String(v ?? '').trim().toLowerCase();

interface GuardianMove {
  accountId: string; account: string; from: string; to: string;
  siblings: string[];      // outros alunos da unidade com o e-mail antigo
  blocked: string | null;  // por que a conta não pode passar para o e-mail novo
}
/**
 * O responsável enxerga os filhos pelo e-mail da ficha. Trocado o e-mail, a conta dele
 * precisa acompanhar: devolve as contas que perderiam este aluno com a mudança pedida.
 */
async function guardianMoves(studentId: string, schoolId: string, current: Record<string, unknown>, body: Record<string, unknown>): Promise<GuardianMove[]> {
  const after = (['mother_email', 'father_email'] as const).map((c) => normEmail(body[c] !== undefined ? body[c] : current[c]));
  const before = [normEmail(current.mother_email), normEmail(current.father_email)];
  const moves: GuardianMove[] = [];
  for (const [i, from] of before.entries()) {
    if (!from || after.includes(from) || moves.some((m) => m.from === from)) continue;
    const acc = await query(
      `SELECT id, name FROM users WHERE LOWER(email) = $1 AND role = 'pais' AND deleted_at IS NULL AND school_id = $2`,
      [from, schoolId]
    );
    if (!acc.rows.length) continue;
    const to = after[i];
    const siblings = await query(
      `SELECT u.name FROM student_profiles sp JOIN users u ON u.id = sp.user_id AND u.deleted_at IS NULL
       WHERE u.school_id = $1 AND u.id <> $2 AND $3 IN (LOWER(TRIM(sp.mother_email)), LOWER(TRIM(sp.father_email)))
       ORDER BY u.name`,
      [schoolId, studentId, from]
    );
    const account = `${acc.rows[0].name} (${from})`;
    let blocked: string | null = null;
    if (!to) blocked = `Sem o e-mail, a conta de ${account} deixa de ver este aluno.`;
    else {
      const taken = await query(`SELECT role, school_id, deleted_at FROM users WHERE LOWER(email) = $1`, [to]);
      const t = taken.rows[0];
      if (t) {
        blocked = t.role === 'pais' && !t.deleted_at && t.school_id === schoolId
          ? `O e-mail ${to} já tem conta de responsável: este aluno passa a aparecer nela e sai da conta de ${account}.`
          : `O e-mail ${to} já é de outra conta do sistema: a conta de ${account} deixa de ver este aluno.`;
      }
    }
    moves.push({ accountId: acc.rows[0].id, account, from, to, siblings: siblings.rows.map((r) => r.name as string), blocked });
  }
  return moves;
}

/** A turma existe, está ativa e é desta unidade? */
async function classBelongsTo(classId: string, schoolId: string): Promise<boolean> {
  const r = await query(`SELECT 1 FROM classes WHERE id = $1 AND school_id = $2 AND active = true`, [classId, schoolId]);
  return r.rows.length > 0;
}

/**
 * Matrícula interna já usada por outro aluno? Vale para a rede toda, porque o
 * aluno pode entrar no sistema digitando a matrícula. Sem diferenciar
 * maiúsculas/espaços.
 */
const ENROLLMENT_TAKEN_MESSAGE = 'Matrícula interna já usada por outro aluno.';
async function enrollmentTaken(value: unknown, excludeUserId?: string): Promise<boolean> {
  const v = value == null ? '' : String(value).trim();
  if (!v) return false;
  const r = await query(
    `SELECT 1 FROM student_profiles sp JOIN users u ON u.id = sp.user_id
     WHERE UPPER(TRIM(sp.internal_enrollment)) = UPPER($1) AND u.deleted_at IS NULL
       AND ($2::uuid IS NULL OR sp.user_id <> $2::uuid)
     LIMIT 1`,
    [v, excludeUserId ?? null]
  );
  return r.rows.length > 0;
}

/** Coloca (ou recoloca) o aluno na turma. */
const ENROLL_SQL =
  `INSERT INTO class_students (class_id, student_id, active) VALUES ($1,$2,true)
   ON CONFLICT (class_id, student_id) DO UPDATE SET active = true`;

// ── GET /api/alunos ──────────────────────────────────────────
// Ficha completa (CPF, código, contatos): só secretaria e coordenação. O professor
// vê os alunos das turmas dele por /api/turmas/:id/alunos.
router.get('/', authorize('admin', 'pedagogico', 'super_admin'), async (req: AuthRequest, res) => {
  try {
    const { role, schoolId } = req.user!;
    const { class_id, search } = req.query;
    const params: unknown[] = [];

    let whereSchool = '';
    if (role !== 'super_admin') {
      params.push(schoolId);
      whereSchool = `AND u.school_id = $${params.length}`;
    }

    let classJoin = '';
    if (class_id) {
      params.push(class_id);
      classJoin = `JOIN class_students cs ON cs.student_id = u.id AND cs.class_id = $${params.length} AND cs.active = true`;
    }

    let searchFilter = '';
    if (search) {
      params.push(`%${search}%`);
      searchFilter = `AND u.name ILIKE $${params.length}`;
    }

    const result = await query(
      `SELECT u.id, u.name, u.email, u.whatsapp, u.active, u.profile_code, u.cpf,
              sp.internal_enrollment,
              to_char(sp.birth_date, 'YYYY-MM-DD') AS birth_date,
              sp.mother_name, sp.mother_email, sp.mother_whatsapp,
              sp.father_name, sp.father_email, sp.father_whatsapp,
              EXISTS(SELECT 1 FROM users pu WHERE pu.role = 'pais' AND pu.deleted_at IS NULL AND pu.school_id = u.school_id
                     AND LOWER(pu.email) = LOWER(TRIM(sp.mother_email))) AS mother_has_access,
              EXISTS(SELECT 1 FROM users pu WHERE pu.role = 'pais' AND pu.deleted_at IS NULL AND pu.school_id IS DISTINCT FROM u.school_id
                     AND LOWER(pu.email) = LOWER(TRIM(sp.mother_email))) AS mother_other_unit,
              EXISTS(SELECT 1 FROM users pu WHERE pu.role = 'pais' AND pu.deleted_at IS NULL AND pu.school_id = u.school_id
                     AND LOWER(pu.email) = LOWER(TRIM(sp.father_email))) AS father_has_access,
              EXISTS(SELECT 1 FROM users pu WHERE pu.role = 'pais' AND pu.deleted_at IS NULL AND pu.school_id IS DISTINCT FROM u.school_id
                     AND LOWER(pu.email) = LOWER(TRIM(sp.father_email))) AS father_other_unit,
              ${role === 'pedagogico' ? '' : `sp.rg, sp.sere_enrollment, sp.address, sp.address_number, sp.address_complement,
              sp.neighborhood, sp.city, sp.state, sp.zip_code, sp.student_email, sp.student_whatsapp,`}
              string_agg(DISTINCT c.full_name, ', ') AS classes,
              COALESCE(array_agg(DISTINCT c.id) FILTER (WHERE c.id IS NOT NULL), '{}') AS class_ids
       FROM users u
       LEFT JOIN student_profiles sp ON sp.user_id = u.id
       ${classJoin}
       LEFT JOIN class_students cs2 ON cs2.student_id = u.id AND cs2.active = true
       LEFT JOIN classes c ON c.id = cs2.class_id AND c.active = true
       WHERE u.role = 'aluno' AND u.deleted_at IS NULL
         ${whereSchool} ${searchFilter}
       GROUP BY u.id, sp.id
       ORDER BY u.name`,
      params
    );
    res.json(result.rows);
  } catch (err) {
    console.error('GET /alunos:', err);
    res.status(500).json({ message: 'Erro ao listar alunos.' });
  }
});

// ── POST /api/alunos/matricular ──────────────────────────────
router.post('/matricular', authorize('admin', 'super_admin'), async (req: AuthRequest, res) => {
  try {
    const { role: authRole, schoolId } = req.user!;
    const {
      name, email, cpf, whatsapp,
      rg, birth_date,
      address, address_number, address_complement, neighborhood, city, state, zip_code,
      internal_enrollment, sere_enrollment,
      mother_name, mother_email, mother_whatsapp,
      father_name, father_email, father_whatsapp,
      student_email, student_whatsapp,
      class_id, school_id,
    } = req.body;

    if (!name || !email || !cpf) {
      res.status(400).json({ message: 'Nome, e-mail e CPF são obrigatórios.' });
      return;
    }

    const problem = contactProblem({ name, email, whatsapp }) ?? profileProblem(req.body);
    if (problem) return res.status(400).json({ message: problem });

    const targetSchool = authRole === 'super_admin' ? (school_id || schoolId) : schoolId;
    const cpfDigits = digitsOf(cpf);
    const birth = parseBirthDate(birth_date);
    if ('error' in birth) return res.status(400).json({ message: birth.error });
    if (class_id && !(await classBelongsTo(class_id, targetSchool))) {
      return res.status(400).json({ message: 'Turma não encontrada nesta unidade.' });
    }
    if (await enrollmentTaken(internal_enrollment)) {
      return res.status(409).json({ message: ENROLLMENT_TAKEN_MESSAGE });
    }

    // Usuário, ficha e vínculo com a turma numa transação só:
    // se qualquer parte falhar (ex.: CPF repetido), nada fica gravado.
    const { userId, profileCode, password } = await withTransaction(async (client) => {
      const created = await withProfileCode(PROFILE_PREFIX.aluno, async (profileCode) => {
        const password = initialPassword(profileCode, cpfDigits);
        const hash = await bcrypt.hash(password, 10);
        const userRes = await client.query(
          `INSERT INTO users (school_id, name, email, password_hash, role, cpf, whatsapp, profile_code, active, must_change_password)
           VALUES ($1,$2,$3,$4,'aluno',$5,$6,$7,true,true) RETURNING id`,
          [targetSchool, name, email.toLowerCase().trim(), hash, cpfDigits || null, whatsapp || null, profileCode]
        );
        return { userId: userRes.rows[0].id as string, profileCode, password };
      }, client);

      await client.query(
        `INSERT INTO student_profiles
           (user_id, school_id, full_name, cpf, rg, birth_date,
            address, address_number, address_complement, neighborhood, city, state, zip_code,
            internal_enrollment, sere_enrollment,
            mother_name, mother_email, mother_whatsapp,
            father_name, father_email, father_whatsapp,
            student_email, student_whatsapp, active)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,true)`,
        [
          created.userId, targetSchool, name,
          cpfDigits || null, rg || null, birth.value,
          address || null, address_number || null, address_complement || null,
          neighborhood || null, city || null, state || null, zip_code || null,
          internal_enrollment || null, sere_enrollment || null,
          mother_name || null, mother_email || null, mother_whatsapp || null,
          father_name || null, father_email || null, father_whatsapp || null,
          student_email || null, student_whatsapp || null,
        ]
      );

      if (class_id) await client.query(ENROLL_SQL, [class_id, created.userId]);
      return created;
    });

    res.status(201).json({ id: userId, profileCode, password, message: 'Aluno matriculado com sucesso.' });
  } catch (err: unknown) {
    if ((err as { code?: string }).code === '23505') {
      res.status(409).json({ message: await duplicateUserMessage(err) });
      return;
    }
    console.error('POST /alunos/matricular:', err);
    res.status(500).json({ message: 'Erro ao matricular aluno.' });
  }
});

// ── POST /api/alunos/import-bulk — importar alunos em lote ──
router.post('/import-bulk', authorize('admin', 'super_admin'), async (req: AuthRequest, res) => {
  try {
    const { role: authRole, schoolId } = req.user!;
    const { alunos: rows } = req.body;

    if (!Array.isArray(rows) || rows.length === 0) {
      return res.status(400).json({ message: 'Nenhum aluno para importar.' });
    }

    type ImportResult = {
      row: number; name: string; success: boolean; error?: string; warnings?: string[];
      profileCode?: string; password?: string; email?: string | null; internalEnrollment?: string | null;
    };
    const results: ImportResult[] = [];

    for (let i = 0; i < rows.length; i++) {
      const s = rows[i];
      const rowNum = i + 1;

      if (!s.name?.trim()) {
        results.push({ row: rowNum, name: s.name || `Linha ${rowNum}`, success: false, error: 'nome é obrigatório.' });
        continue;
      }
      const problem = contactProblem(s) ?? profileProblem(s);
      if (problem) {
        results.push({ row: rowNum, name: s.name.trim().slice(0, 80), success: false, error: problem });
        continue;
      }
      const birth = parseBirthDate(s.birth_date);
      if ('error' in birth) {
        results.push({ row: rowNum, name: s.name.trim(), success: false, error: birth.error });
        continue;
      }

      if (await enrollmentTaken(s.internal_enrollment)) {
        results.push({ row: rowNum, name: s.name.trim(), success: false, error: `${ENROLLMENT_TAKEN_MESSAGE} (${String(s.internal_enrollment).trim()})` });
        continue;
      }

      const targetSchool = authRole === 'super_admin' ? (s.school_id || schoolId) : schoolId;
      const cpfDigits = digitsOf(s.cpf);
      const warnings: string[] = [];
      let classId: string | null = s.class_id || null;
      if (classId && !(await classBelongsTo(classId, targetSchool))) {
        warnings.push('Turma não encontrada nesta unidade — aluno ficou sem turma.');
        classId = null;
      }

      try {
        // Uma transação por linha: se a linha falhar, nada dela fica gravado
        // (e as outras linhas não são afetadas).
        const { profileCode, password } = await withTransaction(async (client) => {
          return withProfileCode(PROFILE_PREFIX.aluno, async (profileCode) => {
            // Mesma regra de todos: CÓDIGO@3 primeiros dígitos do CPF, ou CÓDIGO@CC2 sem CPF
            const password = initialPassword(profileCode, cpfDigits);
            const hash = await bcrypt.hash(password, 10);
            const userRes = await client.query(
              `INSERT INTO users (school_id, name, email, password_hash, role, cpf, whatsapp, profile_code, active, must_change_password)
               VALUES ($1,$2,$3,$4,'aluno',$5,$6,$7,true,true) RETURNING id`,
              [targetSchool, s.name.trim(), s.email?.trim() ? s.email.toLowerCase().trim() : null, hash, cpfDigits || null, s.whatsapp?.trim() || null, profileCode]
            );
            const userId = userRes.rows[0].id as string;

            await client.query(
              `INSERT INTO student_profiles
                 (user_id, school_id, full_name, cpf, rg, birth_date,
                  address, address_number, address_complement, neighborhood, city, state, zip_code,
                  internal_enrollment, sere_enrollment,
                  mother_name, mother_email, mother_whatsapp,
                  father_name, father_email, father_whatsapp,
                  student_email, student_whatsapp, active)
               VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,true)`,
              [
                userId, targetSchool, s.name.trim(),
                cpfDigits || null, s.rg || null, birth.value,
                s.address || null, s.address_number || null, s.address_complement || null,
                s.neighborhood || null, s.city || null, s.state || null, s.zip_code || null,
                s.internal_enrollment || null, s.sere_enrollment || null,
                s.mother_name || null, s.mother_email || null, s.mother_whatsapp || null,
                s.father_name || null, s.father_email || null, s.father_whatsapp || null,
                s.student_email || null, s.student_whatsapp || null,
              ]
            );

            if (classId) await client.query(ENROLL_SQL, [classId, userId]);
            return { profileCode, password };
          }, client);
        });

        results.push({
          row: rowNum, name: s.name.trim(), success: true, profileCode, password,
          email: s.email?.trim() ? s.email.toLowerCase().trim() : null,
          internalEnrollment: s.internal_enrollment || null,
          ...(warnings.length ? { warnings } : {}),
        });
      } catch (err: any) {
        if (err.code !== '23505') console.error(`POST /alunos/import-bulk linha ${rowNum}:`, err);
        const msg = err.code === '23505' ? await duplicateUserMessage(err) : 'Erro ao matricular aluno.';
        results.push({ row: rowNum, name: s.name || `Linha ${rowNum}`, success: false, error: msg });
      }
    }

    const successCount = results.filter(r => r.success).length;
    res.status(207).json({ results, successCount, totalCount: rows.length });
  } catch (err) {
    console.error('POST /alunos/import-bulk:', err);
    res.status(500).json({ message: 'Erro na importação de alunos.' });
  }
});

// ── PUT /api/alunos/:id — editar dados do aluno ──────────────
router.put('/:id', authorize('admin', 'super_admin'), async (req: AuthRequest, res) => {
  try {
    const { role, schoolId } = req.user!;
    const found = await query(
      `SELECT id, school_id FROM users WHERE id = $1 AND role = 'aluno' AND deleted_at IS NULL`,
      [req.params.id]
    );
    const aluno = found.rows[0];
    if (!aluno || (role !== 'super_admin' && aluno.school_id !== schoolId)) {
      return res.status(404).json({ message: 'Aluno não encontrado.' });
    }

    const b = req.body ?? {};
    if (b.name !== undefined && !String(b.name ?? '').trim()) {
      return res.status(400).json({ message: 'O nome não pode ficar vazio.' });
    }
    const cur = (await query(
      `SELECT internal_enrollment, cpf, mother_email, father_email FROM student_profiles WHERE user_id = $1`, [aluno.id]
    )).rows[0] ?? {};
    const changed = (col: string) => b[col] !== undefined && normEmail(b[col]) !== normEmail(cur[col]);
    const cpfChanged = b.cpf !== undefined && (digitsOf(b.cpf) !== digitsOf(cur.cpf) || !!cpfProblem(b.cpf));
    const problem = contactProblem(b) ?? profileProblem({ ...b, cpf: cpfChanged ? b.cpf : undefined })
      ?? (changed('mother_email') ? contactProblem({ email: b.mother_email }, ' da mãe') : null)
      ?? (changed('father_email') ? contactProblem({ email: b.father_email }, ' do pai') : null);
    if (problem) return res.status(400).json({ message: problem });
    const birth = b.birth_date !== undefined ? parseBirthDate(b.birth_date) : null;
    if (birth && 'error' in birth) return res.status(400).json({ message: birth.error });
    if (b.internal_enrollment !== undefined) {
      // Só confere se mudou (repetidas antigas continuam editáveis)
      const before = String(cur.internal_enrollment ?? '').trim().toUpperCase();
      const after = String(b.internal_enrollment ?? '').trim().toUpperCase();
      if (after && after !== before && (await enrollmentTaken(b.internal_enrollment, aluno.id))) {
        return res.status(409).json({ message: ENROLLMENT_TAKEN_MESSAGE });
      }
    }

    // A conta do responsável acompanha o e-mail novo. Com irmãos ou e-mail já em uso, quem
    // edita escolhe antes: guardian_scope = 'all' (todos os filhos) ou 'only' (só este aluno).
    const moves = await guardianMoves(aluno.id, aluno.school_id, cur, b);
    const scope = b.guardian_scope === 'all' || b.guardian_scope === 'only' ? b.guardian_scope : null;
    const pending = moves.filter((m) => m.blocked || m.siblings.length);
    if (pending.length && !scope) {
      return res.status(409).json({
        code: 'GUARDIAN_EMAIL',
        can_update_all: pending.some((m) => !m.blocked),
        message: pending.map((m) => m.blocked
          ?? `A conta de ${m.account} também é usada por: ${m.siblings.join(', ')}. Trocando só neste aluno, ela deixa de vê-lo.`).join('\n'),
      });
    }
    const moving = moves.filter((m) => !m.blocked && (!m.siblings.length || scope === 'all'));

    const opt = (v: unknown) => (v == null || String(v).trim() === '' ? null : String(v).trim());

    await withTransaction(async (client) => {
      // Conta de acesso
      const uSets: string[] = []; const uVals: unknown[] = [];
      if (b.name !== undefined)     { uVals.push(String(b.name).trim()); uSets.push(`name = $${uVals.length}`); }
      if (b.email !== undefined)    { uVals.push(opt(b.email)?.toLowerCase() ?? null); uSets.push(`email = $${uVals.length}`); }
      if (b.whatsapp !== undefined) { uVals.push(opt(b.whatsapp)); uSets.push(`whatsapp = $${uVals.length}`); }
      if (cpfChanged) { uVals.push(digitsOf(b.cpf) || null); uSets.push(`cpf = $${uVals.length}`); }
      if (uSets.length) {
        uVals.push(aluno.id);
        await client.query(`UPDATE users SET ${uSets.join(', ')}, updated_at = NOW() WHERE id = $${uVals.length}`, uVals);
      }

      // Ficha
      const pSets: string[] = []; const pVals: unknown[] = [];
      if (b.name !== undefined) { pVals.push(String(b.name).trim()); pSets.push(`full_name = $${pVals.length}`); }
      if (birth && 'value' in birth) { pVals.push(birth.value); pSets.push(`birth_date = $${pVals.length}`); }
      if (cpfChanged) { pVals.push(digitsOf(b.cpf) || null); pSets.push(`cpf = $${pVals.length}`); }
      for (const col of Object.keys(PROFILE_FIELDS)) {
        if (b[col] !== undefined) { pVals.push(opt(b[col])); pSets.push(`${col} = $${pVals.length}`); }
      }
      if (pSets.length) {
        pVals.push(aluno.id);
        await client.query(`UPDATE student_profiles SET ${pSets.join(', ')} WHERE user_id = $${pVals.length}`, pVals);
      }

      // Conta do responsável: mesma senha, e-mail novo. A sessão aberta cai, porque o login leva o e-mail.
      for (const m of moving) {
        await client.query(
          `UPDATE users SET email = $1, session_version = session_version + 1, updated_at = NOW() WHERE id = $2`,
          [m.to, m.accountId]
        );
        for (const col of ['mother_email', 'father_email']) {
          await client.query(
            `UPDATE student_profiles SET ${col} = $1 WHERE school_id = $2 AND LOWER(TRIM(${col})) = $3`,
            [m.to, aluno.school_id, m.from]
          );
        }
      }
    });
    forgetUserStatus(aluno.id);
    moving.forEach((m) => forgetUserStatus(m.accountId));
    res.json({
      message: ['Aluno atualizado.', ...moving.map((m) =>
        `A conta de ${m.account} agora entra com ${m.to}, com a mesma senha.`)].join(' '),
      accounts_moved: moving.length,
    });
  } catch (err) {
    if ((err as { code?: string }).code === '23505') {
      res.status(409).json({ message: await duplicateUserMessage(err) });
      return;
    }
    console.error('PUT /alunos/:id:', err);
    res.status(500).json({ message: 'Erro ao atualizar aluno.' });
  }
});

// ── GET /api/alunos/filhos ───────────────────────────────────
// Para responsáveis: todos os alunos cujo e-mail da mãe/pai é o e-mail da conta
router.get('/filhos', authorize('pais'), async (req: AuthRequest, res) => {
  try {
    const ids = await parentChildIds(req.user!.email, req.user!.schoolId);
    if (!ids.length) { res.json([]); return; }
    const result = await query(
      `SELECT u.id, u.name, u.email, u.profile_code,
              sp.internal_enrollment, to_char(sp.birth_date, 'YYYY-MM-DD') AS birth_date,
              string_agg(DISTINCT c.full_name, ', ') AS classes
       FROM users u
       JOIN student_profiles sp ON sp.user_id = u.id
       LEFT JOIN class_students cs ON cs.student_id = u.id AND cs.active = true
       LEFT JOIN classes c ON c.id = cs.class_id AND c.active = true
       WHERE u.id = ANY($1::uuid[])
       GROUP BY u.id, u.name, u.email, u.profile_code, sp.internal_enrollment, sp.birth_date
       ORDER BY u.name`,
      [ids]
    );
    res.json(result.rows);
  } catch (err) {
    console.error('GET /alunos/filhos:', err);
    res.status(500).json({ message: 'Erro ao buscar filhos.' });
  }
});

/** Responde 404 se quem pede não pode ver este aluno. Devolve o id do aluno ou null. */
async function studentTarget(req: AuthRequest, res: import('express').Response): Promise<string | null> {
  const user = req.user!;
  const targetId = user.role === 'aluno' ? user.id : String(req.params.id);
  if (!(await canViewStudent(user, targetId))) {
    res.status(404).json({ message: 'Aluno não encontrado.' });
    return null;
  }
  return targetId;
}

// ── GET /api/alunos/:id/anos ─────────────────────────────────
// Anos letivos com notas ou chamadas (mais recente primeiro), para escolher no boletim.
router.get('/:id/anos', async (req: AuthRequest, res) => {
  try {
    const targetId = await studentTarget(req, res);
    if (!targetId) return;
    res.json(await studentYears(targetId));
  } catch (err) {
    console.error('GET /alunos/:id/anos:', err);
    res.status(500).json({ message: 'Erro ao buscar os anos letivos.' });
  }
});

// ── GET /api/alunos/:id/notas?year= ──────────────────────────
// De um ano letivo só: o pedido ou o mais recente com dados.
router.get('/:id/notas', async (req: AuthRequest, res) => {
  try {
    const targetId = await studentTarget(req, res);
    if (!targetId) return;

    const result = await query(
      `SELECT g.bimester, g.score, g.recovery_score, g.final_score,
              sub.id AS subject_id, sub.name AS subject_name, sub.color AS subject_color,
              c.full_name AS class_name
       FROM (${studentGradesSql('$1', '$2')}) g
       JOIN subjects sub ON sub.id = g.subject_id
       JOIN classes c ON c.id = g.class_id
       ORDER BY sub.name, g.bimester`,
      [targetId, await pickStudentYear(targetId, req.query.year)]
    );
    res.json(result.rows);
  } catch (err) {
    console.error('GET /alunos/:id/notas:', err);
    res.status(500).json({ message: 'Erro ao buscar notas.' });
  }
});

// ── GET /api/alunos/:id/disciplinas ──────────────────────────
// Disciplinas das turmas ativas do aluno (inclusive as que ainda não têm nota).
router.get('/:id/disciplinas', async (req: AuthRequest, res) => {
  try {
    const targetId = await studentTarget(req, res);
    if (!targetId) return;

    const result = await query(
      `SELECT DISTINCT sub.id AS subject_id, sub.name AS subject_name, sub.color AS subject_color
       FROM class_subjects cs
       JOIN subjects sub ON sub.id = cs.subject_id AND sub.active = true
       WHERE cs.class_id IN (${currentClassesSql('$1')})
       ORDER BY sub.name`,
      [targetId]
    );
    res.json(result.rows);
  } catch (err) {
    console.error('GET /alunos/:id/disciplinas:', err);
    res.status(500).json({ message: 'Erro ao buscar disciplinas.' });
  }
});

// ── GET /api/alunos/:id/frequencia?year= ─────────────────────
// De um ano letivo só: o pedido ou o mais recente com dados.
router.get('/:id/frequencia', async (req: AuthRequest, res) => {
  try {
    const targetId = await studentTarget(req, res);
    if (!targetId) return;

    const result = await query(
      `SELECT sub.id AS subject_id, sub.name AS subject_name, sub.color AS subject_color,
              COUNT(*) FILTER (WHERE ar.status = 'presente') AS presencas,
              COUNT(*) FILTER (WHERE ar.status = 'falta') AS faltas,
              COUNT(*) FILTER (WHERE ar.status = 'justificada') AS justificadas,
              COUNT(*) AS total,
              -- Falta justificada conta como presença na frequência
              ROUND(COUNT(*) FILTER (WHERE ar.status IN ('presente', 'justificada'))::numeric / NULLIF(COUNT(*), 0) * 100, 1) AS percentual
       FROM attendance_records ar
       JOIN attendance a ON a.id = ar.attendance_id
       JOIN subjects sub ON sub.id = a.subject_id
       JOIN classes c ON c.id = a.class_id
       JOIN academic_years ay ON ay.id = c.academic_year_id
       WHERE ar.student_id = $1 AND ay.year = $2::int
       GROUP BY sub.id, sub.name, sub.color
       ORDER BY sub.name`,
      [targetId, await pickStudentYear(targetId, req.query.year)]
    );
    res.json(result.rows);
  } catch (err) {
    console.error('GET /alunos/:id/frequencia:', err);
    res.status(500).json({ message: 'Erro ao buscar frequência.' });
  }
});

// ── GET /api/alunos/:id/atividades ───────────────────────────
router.get('/:id/atividades', async (req: AuthRequest, res) => {
  try {
    const targetId = await studentTarget(req, res);
    if (!targetId) return;

    const result = await query(
      `SELECT a.id, a.title, a.activity_type, a.bimester, a.max_score, a.available_until,
              sub.name AS subject_name, sub.color AS subject_color,
              ar.status, ar.final_score, ar.finished_at
       FROM activities a
       JOIN subjects sub ON sub.id = a.subject_id
       LEFT JOIN activity_results ar ON ar.activity_id = a.id AND ar.student_id = $1
       WHERE a.class_id IN (${currentClassesSql('$1')}) AND a.published = true
         AND (a.available_from IS NULL OR a.available_from <= NOW())
       ORDER BY a.available_from DESC NULLS LAST, a.created_at DESC`,
      [targetId]
    );
    res.json(result.rows);
  } catch (err) {
    console.error('GET /alunos/:id/atividades:', err);
    res.status(500).json({ message: 'Erro ao buscar atividades.' });
  }
});

/** A conta do responsável só enxerga os alunos da unidade dela. */
const otherUnitMessage = (email: string, label: string) =>
  `O e-mail ${email} já é da conta de um responsável em outra unidade, que não enxerga este aluno. Cadastre outro e-mail ${label} no aluno (botão Editar) e crie o acesso com ele.`;

/** Carrega o aluno (no escopo do admin) e o e-mail/nome do responsável escolhido. */
async function loadGuardian(req: AuthRequest): Promise<
  { error: string; status: number } | { which: 'mae' | 'pai'; label: string; email: string; name: string; whatsapp: string | null; schoolId: string }
> {
  const which = req.body?.which === 'pai' ? 'pai' : req.body?.which === 'mae' ? 'mae' : null;
  if (!which) return { status: 400, error: 'Escolha mãe ou pai.' };
  const st = await query(
    `SELECT u.name, u.school_id, sp.mother_name, sp.mother_email, sp.mother_whatsapp,
            sp.father_name, sp.father_email, sp.father_whatsapp
     FROM users u JOIN student_profiles sp ON sp.user_id = u.id
     WHERE u.id = $1 AND u.role = 'aluno' AND u.deleted_at IS NULL`,
    [String(req.params.id)]
  );
  const s = st.rows[0];
  if (!s || (req.user!.role !== 'super_admin' && s.school_id !== req.user!.schoolId)) {
    return { status: 404, error: 'Aluno não encontrado.' };
  }
  const label = which === 'mae' ? 'da mãe' : 'do pai';
  const email = String((which === 'mae' ? s.mother_email : s.father_email) ?? '').trim().toLowerCase();
  if (!email) return { status: 400, error: `Cadastre o e-mail ${label} no aluno (botão Editar) antes de criar o acesso.` };
  const name = String((which === 'mae' ? s.mother_name : s.father_name) ?? '').trim()
    || `${which === 'mae' ? 'Mãe' : 'Pai'} de ${s.name}`;
  const whatsapp = (which === 'mae' ? s.mother_whatsapp : s.father_whatsapp) || null;
  return { which, label, email, name, whatsapp, schoolId: s.school_id };
}

// ── POST /api/alunos/:id/responsavel/nova-senha ──────────────
router.post('/:id/responsavel/nova-senha', authorize('admin', 'super_admin'), async (req: AuthRequest, res) => {
  try {
    const g = await loadGuardian(req);
    if ('error' in g) { res.status(g.status).json({ message: g.error }); return; }
    const acc = await query(
      `SELECT id, name, school_id FROM users WHERE LOWER(email) = $1 AND role = 'pais' AND deleted_at IS NULL`,
      [g.email]
    );
    const parent = acc.rows[0];
    if (!parent) { res.status(404).json({ message: `Ainda não existe acesso para ${g.email}. Use "Criar acesso".` }); return; }
    if (parent.school_id !== g.schoolId) {
      res.status(409).json({ message: otherUnitMessage(g.email, g.label) }); return;
    }
    const password = generateTempPassword();
    await query(
      `UPDATE users SET password_hash = $1, session_version = session_version + 1, updated_at = NOW() WHERE id = $2`,
      [await bcrypt.hash(password, 10), parent.id]
    );
    forgetUserStatus(parent.id);
    res.json({ name: parent.name, email: g.email, password, message: 'Nova senha gerada.' });
  } catch (err) {
    console.error('POST /alunos/:id/responsavel/nova-senha:', err);
    res.status(500).json({ message: 'Erro ao gerar nova senha.' });
  }
});

// ── POST /api/alunos/:id/responsavel ─────────────────────────
// Cria a conta de acesso da mãe ou do pai a partir do e-mail cadastrado no aluno
router.post('/:id/responsavel', authorize('admin', 'super_admin'), async (req: AuthRequest, res) => {
  try {
    const studentId = String(req.params.id);
    const { role, schoolId } = req.user!;
    const which = req.body?.which === 'pai' ? 'pai' : req.body?.which === 'mae' ? 'mae' : null;
    if (!which) { res.status(400).json({ message: 'Escolha mãe ou pai.' }); return; }

    const st = await query(
      `SELECT u.name, u.school_id, sp.mother_name, sp.mother_email, sp.mother_whatsapp,
              sp.father_name, sp.father_email, sp.father_whatsapp
       FROM users u JOIN student_profiles sp ON sp.user_id = u.id
       WHERE u.id = $1 AND u.role = 'aluno' AND u.deleted_at IS NULL`,
      [studentId]
    );
    const s = st.rows[0];
    if (!s || (role !== 'super_admin' && s.school_id !== schoolId)) {
      res.status(404).json({ message: 'Aluno não encontrado.' }); return;
    }

    const label = which === 'mae' ? 'da mãe' : 'do pai';
    const email = String((which === 'mae' ? s.mother_email : s.father_email) ?? '').trim().toLowerCase();
    if (!email) {
      res.status(400).json({ message: `Cadastre o e-mail ${label} no aluno (botão Editar) antes de criar o acesso.` }); return;
    }
    const name = String((which === 'mae' ? s.mother_name : s.father_name) ?? '').trim()
      || `${which === 'mae' ? 'Mãe' : 'Pai'} de ${s.name}`;
    const whatsapp = (which === 'mae' ? s.mother_whatsapp : s.father_whatsapp) || null;

    const problem = contactProblem({ name, email, whatsapp }, ` ${label}`);
    if (problem) { res.status(400).json({ message: `${problem} Corrija no aluno (botão Editar).` }); return; }

    const existing = await query(`SELECT role, school_id FROM users WHERE LOWER(email) = $1 AND deleted_at IS NULL`, [email]);
    if (existing.rows.length) {
      const msg = existing.rows[0].role === 'pais' && existing.rows[0].school_id !== s.school_id
        ? otherUnitMessage(email, label)
        : existing.rows[0].role === 'pais'
        ? `Já existe um acesso de responsável com o e-mail ${email}. Ele já enxerga este aluno.`
        : `O e-mail ${email} já é usado por outra conta do sistema. Use outro e-mail ${label}.`;
      res.status(409).json({ message: msg }); return;
    }

    const password = generateTempPassword();
    const hash = await bcrypt.hash(password, 10);
    await query(
      `INSERT INTO users (school_id, name, email, password_hash, role, whatsapp)
       VALUES ($1,$2,$3,$4,'pais',$5)`,
      [s.school_id, name, email, hash, whatsapp]
    );
    res.status(201).json({ name, email, password, message: 'Acesso do responsável criado.' });
  } catch (err) {
    if ((err as { code?: string }).code === '23505') {
      res.status(409).json({ message: await duplicateUserMessage(err) }); return;
    }
    console.error('POST /alunos/:id/responsavel:', err);
    res.status(500).json({ message: 'Erro ao criar acesso do responsável.' });
  }
});

export default router;
