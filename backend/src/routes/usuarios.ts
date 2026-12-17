import { Router } from 'express';
import bcrypt from 'bcrypt';
import { query, withTransaction } from '../config/database';
import { authenticate, authorize, AuthRequest, forgetUserStatus } from '../middleware/auth';
import { sendWelcomeEmail } from '../config/mailer';
import { generateToken, renewToken } from '../config/jwt';
import type { PoolClient } from 'pg';
import { contactProblem } from '../utils/contact';
import { generateTempPassword, mustChangeOnFirstAccess, passwordProblem } from '../utils/passwords';
import { duplicateUserMessage, initialPassword, prefixForRole, withProfileCode } from '../utils/profileCode';
import { describeLinkIssues, linkTeacherToClass } from '../utils/teacherLinks';

const router = Router();
router.use(authenticate);
router.use(authorize('admin', 'super_admin'));

// Admin só gerencia usuários da própria unidade e nunca um super admin.
async function findManageableUser(req: AuthRequest) {
  const r = await query(
    `SELECT id, school_id, email, role, active, deleted_at FROM users WHERE id = $1`,
    [req.params.id]
  );
  const u = r.rows[0];
  if (!u) return null;
  if (req.user!.role !== 'super_admin' && (u.school_id !== req.user!.schoolId || u.role === 'super_admin')) return null;
  return u as { id: string; school_id: string | null; email: string | null; role: string; active: boolean; deleted_at: string | null };
}

// ── GET /api/usuarios ────────────────────────────────────────
router.get('/', async (req: AuthRequest, res) => {
  try {
    const { role, schoolId } = req.user!;
    const { role: filterRole, search, active } = req.query;
    // ?removidos=1: quem foi removido e pode ser restaurado (só Admin geral)
    const removed = req.query.removidos === '1' && role === 'super_admin';

    const params: unknown[] = [];
    let where = `WHERE u.deleted_at IS ${removed ? 'NOT NULL' : 'NULL'}`;

    if (role !== 'super_admin') {
      params.push(schoolId);
      where += ` AND u.school_id = $${params.length}`;
    }

    if (filterRole) { params.push(filterRole); where += ` AND u.role = $${params.length}`; }
    if (search) { params.push(`%${search}%`); where += ` AND u.name ILIKE $${params.length}`; }
    if (active !== undefined) { params.push(active === 'true'); where += ` AND u.active = $${params.length}`; }

    const result = await query(
      `SELECT u.id, u.name, u.email, u.role, u.whatsapp, u.active, u.created_at, u.last_login, u.deleted_at,
              u.profile_code, u.cpf,
              s.name AS school_name,
              -- Professores: turmas em que estão e disciplinas que lecionam em cada uma
              CASE WHEN u.role = 'professor' THEN COALESCE((
                SELECT json_agg(json_build_object(
                  'class_id', c.id,
                  'full_name', c.full_name,
                  'subjects', COALESCE((
                    SELECT json_agg(sub.name ORDER BY sub.name)
                    FROM class_subjects cs
                    JOIN subjects sub ON sub.id = cs.subject_id AND sub.active = true
                    WHERE cs.class_id = c.id AND cs.teacher_id = u.id
                  ), '[]'::json)
                ) ORDER BY c.full_name)
                FROM class_teachers ct
                JOIN classes c ON c.id = ct.class_id AND c.active = true
                WHERE ct.teacher_id = u.id
              ), '[]'::json) END AS links
       FROM users u
       LEFT JOIN schools s ON s.id = u.school_id
       ${where}
       ORDER BY ${removed ? 'u.deleted_at DESC' : 'u.role, u.name'}`,
      params
    );
    res.json(result.rows);
  } catch (err) {
    console.error('GET /usuarios:', err);
    res.status(500).json({ message: 'Erro ao listar usuários.' });
  }
});

// ── POST /api/usuarios ───────────────────────────────────────
router.post('/', async (req: AuthRequest, res) => {
  try {
    const { role: authRole, schoolId } = req.user!;
    const { name, email, password, role, whatsapp, school_id, cpf } = req.body;

    if (!name?.trim() || !email?.trim()) {
      return res.status(400).json({ message: 'Nome e e-mail são obrigatórios.' });
    }
    const problem = contactProblem({ name, email, whatsapp }) ?? (password ? passwordProblem(password) : null);
    if (problem) return res.status(400).json({ message: problem });
    const VALID_ROLES = ['super_admin', 'admin', 'pedagogico', 'professor', 'aluno', 'pais'];
    if (!VALID_ROLES.includes(role)) {
      return res.status(400).json({ message: 'Perfil inválido.' });
    }
    // Só o Admin geral cria outro Admin geral
    if (role === 'super_admin' && authRole !== 'super_admin') {
      return res.status(403).json({ message: 'Você não pode criar um Admin geral.' });
    }
    // CPF guardado só com os números (aceita digitado com pontos e traço).
    const cpfDigits = cpf ? String(cpf).replace(/\D/g, '') : '';
    if (cpf && cpfDigits.length !== 11) {
      return res.status(400).json({ message: 'CPF inválido (use 11 dígitos).' });
    }
    let targetSchool: string | null = authRole === 'super_admin' ? (school_id || schoolId || null) : schoolId;
    if (role === 'super_admin') targetSchool = null;
    else if (!targetSchool) {
      return res.status(400).json({ message: 'Escolha a unidade do usuário.' });
    } else if (authRole === 'super_admin') {
      const s = await query(`SELECT 1 FROM schools WHERE id::text = $1 AND deleted_at IS NULL`, [String(targetSchool)]);
      if (!s.rows.length) return res.status(400).json({ message: 'Unidade não encontrada.' });
    }

    // Perfis da escola sempre ganham código. Sem senha digitada, a inicial é
    // CÓDIGO@3 primeiros dígitos do CPF (ou CÓDIGO@CC2 sem CPF).
    const rolesWithCode = ['pedagogico', 'professor', 'aluno', 'admin'];
    const insertUser = async (profileCode: string | null, db?: PoolClient) => {
      const finalPassword = password
        || (profileCode ? initialPassword(profileCode, cpf) : 'Colegio@2025');
      const hash = await bcrypt.hash(finalPassword, 10);
      const result = await (db ? db.query.bind(db) : query)(
        `INSERT INTO users (school_id, name, email, password_hash, role, whatsapp, cpf, profile_code, must_change_password)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
        [targetSchool, name.trim(), email.toLowerCase().trim(), hash, role, whatsapp || null, cpfDigits || null, profileCode, mustChangeOnFirstAccess(role)]
      );
      return { userId: result.rows[0].id as string, profileCode, finalPassword };
    };

    const { userId, profileCode, finalPassword } = rolesWithCode.includes(role)
      ? await withProfileCode(prefixForRole(role), insertUser)
      : await insertUser(null);

    // E-mail de boas-vindas (não bloqueia — falha não afeta a resposta)
    if (profileCode) {
      sendWelcomeEmail({
        to: email.toLowerCase().trim(),
        name: name.trim(),
        profileCode,
        password: finalPassword,
        role,
      }).catch(() => {});
    }

    res.status(201).json({
      id: userId, profileCode, initialPassword: finalPassword,
      message: 'Usuário criado com sucesso.',
    });
  } catch (err: unknown) {
    if ((err as { code?: string }).code === '23505') {
      res.status(409).json({ message: await duplicateUserMessage(err) });
      return;
    }
    console.error('POST /usuarios:', err);
    res.status(500).json({ message: 'Erro ao criar usuário.' });
  }
});

// ── POST /api/usuarios/import — importar usuários em lote ───
router.post('/import', async (req: AuthRequest, res) => {
  try {
    const { role: authRole, schoolId } = req.user!;
    const { usuarios: rows } = req.body;

    if (!Array.isArray(rows) || rows.length === 0) {
      return res.status(400).json({ message: 'Nenhum usuário para importar.' });
    }

    type ImportResult = { row: number; name: string; success: boolean; error?: string; warnings?: string[] };
    const results: ImportResult[] = [];

    for (let i = 0; i < rows.length; i++) {
      const u = rows[i];
      const rowNum = i + 1;

      if (!u.name?.trim() || !u.email?.trim()) {
        results.push({ row: rowNum, name: u.name || `Linha ${rowNum}`, success: false, error: 'nome e email são obrigatórios.' });
        continue;
      }

      const problem = contactProblem(u);
      if (problem) {
        results.push({ row: rowNum, name: String(u.name).trim().slice(0, 80), success: false, error: problem });
        continue;
      }

      const role = u.role || 'professor';
      // Importação em lote: só equipe da unidade (nunca Admin geral)
      if (!['professor', 'pedagogico', 'admin'].includes(role)) {
        results.push({ row: rowNum, name: u.name, success: false, error: 'perfil inválido (use professor, pedagogico ou admin).' });
        continue;
      }
      const targetSchool = authRole === 'super_admin' ? (u.school_id || schoolId) : schoolId;
      const cpfDigits = u.cpf ? String(u.cpf).replace(/\D/g, '') : '';
      if (cpfDigits && cpfDigits.length !== 11) {
        results.push({ row: rowNum, name: u.name, success: false, error: 'CPF inválido (use 11 dígitos).' });
        continue;
      }

      try {
        const { userId, profileCode, finalPassword } = await withProfileCode(prefixForRole(role), async (profileCode, db) => {
          const finalPassword = initialPassword(profileCode, u.cpf);
          const hash = await bcrypt.hash(finalPassword, 10);
          const r = await db.query(
            `INSERT INTO users (school_id, name, email, password_hash, role, cpf, whatsapp, profile_code, must_change_password)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,true) RETURNING id`,
            [targetSchool, u.name.trim(), u.email.toLowerCase().trim(), hash, role, cpfDigits || null, u.whatsapp?.trim() || null, profileCode]
          );
          return { userId: r.rows[0].id as string, profileCode, finalPassword };
        });

        sendWelcomeEmail({ to: u.email.toLowerCase().trim(), name: u.name.trim(), profileCode, password: finalPassword, role }).catch(() => {});

        // Vincular às turmas (IDs já resolvidos no frontend), só nas disciplinas que cada turma tem
        const warnings: string[] = [];
        if (role === 'professor' && Array.isArray(u.class_ids)) {
          for (const classId of u.class_ids as string[]) {
            const cls = await query(
              `SELECT full_name FROM classes WHERE id = $1 AND school_id = $2 AND active = true`,
              [classId, targetSchool]
            );
            if (!cls.rows.length) continue;
            const link = await linkTeacherToClass(classId, userId, Array.isArray(u.subject_ids) ? u.subject_ids : []);
            warnings.push(...describeLinkIssues(cls.rows[0].full_name, link));
          }
        }

        results.push({ row: rowNum, name: u.name.trim(), success: true, ...(warnings.length ? { warnings } : {}) });
      } catch (err: any) {
        const msg = err.code === '23505' ? await duplicateUserMessage(err) : 'Erro ao criar usuário.';
        if (err.code !== '23505') console.error(`POST /usuarios/import linha ${rowNum}:`, err);
        results.push({ row: rowNum, name: u.name || `Linha ${rowNum}`, success: false, error: msg });
      }
    }

    const successCount = results.filter(r => r.success).length;
    res.status(207).json({ results, successCount, totalCount: rows.length });
  } catch (err) {
    console.error('POST /usuarios/import:', err);
    res.status(500).json({ message: 'Erro na importação.' });
  }
});

// ── PUT /api/usuarios/:id ────────────────────────────────────
router.put('/:id', async (req: AuthRequest, res) => {
  try {
    const target = await findManageableUser(req);
    if (!target || target.deleted_at) return res.status(404).json({ message: 'Usuário não encontrado.' });

    const { name, email, whatsapp, active, password } = req.body;
    if (active === false && target.id === req.user!.id) {
      return res.status(400).json({ message: 'Você não pode desativar a própria conta.' });
    }
    if (name !== undefined && !String(name ?? '').trim()) {
      return res.status(400).json({ message: 'O nome não pode ficar vazio.' });
    }
    if (email !== undefined && !String(email ?? '').trim()) {
      return res.status(400).json({ message: 'O e-mail não pode ficar vazio.' });
    }

    const problem = contactProblem({ name, email, whatsapp }) ?? (password ? passwordProblem(password) : null);
    if (problem) return res.status(400).json({ message: problem });

    const updates: string[] = [];
    const params: unknown[] = [];

    if (name !== undefined) { params.push(String(name).trim()); updates.push(`name = $${params.length}`); }
    if (email !== undefined) { params.push(String(email).toLowerCase().trim()); updates.push(`email = $${params.length}`); }
    if (whatsapp !== undefined) { params.push(whatsapp || null); updates.push(`whatsapp = $${params.length}`); }
    if (active !== undefined) { params.push(active === true); updates.push(`active = $${params.length}`); }
    if (password) {
      // Senha definida por outra pessoa é provisória: a equipe troca no próximo acesso
      params.push(await bcrypt.hash(password, 10)); updates.push(`password_hash = $${params.length}`);
      updates.push('session_version = session_version + 1'); // encerra as sessões abertas
      if (target.id !== req.user!.id) { params.push(mustChangeOnFirstAccess(target.role)); updates.push(`must_change_password = $${params.length}`); }
    }

    if (!updates.length) { res.status(400).json({ message: 'Nenhum campo para atualizar.' }); return; }

    // O responsável enxerga os filhos pelo e-mail da ficha: trocou aqui, troca lá também.
    // A sessão aberta cai, porque o login leva o e-mail.
    const oldEmail = String(target.email ?? '').trim().toLowerCase();
    const newEmail = email !== undefined ? String(email).toLowerCase().trim() : oldEmail;
    const guardianMoved = target.role === 'pais' && !!oldEmail && newEmail !== oldEmail;
    if (guardianMoved && !password) updates.push('session_version = session_version + 1');

    params.push(target.id);
    const { updated, children } = await withTransaction(async (db) => {
      const updated = await db.query(
        `UPDATE users SET ${updates.join(', ')}, updated_at=NOW() WHERE id = $${params.length} RETURNING session_version`,
        params
      );
      if (!guardianMoved) return { updated, children: 0 };
      const sheets = await db.query(
        `UPDATE student_profiles SET
           mother_email = CASE WHEN LOWER(TRIM(mother_email)) = $2 THEN $1 ELSE mother_email END,
           father_email = CASE WHEN LOWER(TRIM(father_email)) = $2 THEN $1 ELSE father_email END
         WHERE school_id = $3 AND $2 IN (LOWER(TRIM(mother_email)), LOWER(TRIM(father_email)))`,
        [newEmail, oldEmail, target.school_id]
      );
      return { updated, children: sheets.rowCount ?? 0 };
    });
    forgetUserStatus(target.id);

    // Trocou a própria senha: recebe um token novo para continuar logado
    const token = password && target.id === req.user!.id
      ? renewToken(req.user!, updated.rows[0].session_version) : undefined;
    res.json({ message: 'Usuário atualizado.', token, ...(guardianMoved ? { children_updated: children } : {}) });
  } catch (err) {
    if ((err as { code?: string }).code === '23505') {
      res.status(409).json({ message: await duplicateUserMessage(err) });
      return;
    }
    console.error('PUT /usuarios/:id:', err);
    res.status(500).json({ message: 'Erro ao atualizar usuário.' });
  }
});

// ── POST /api/usuarios/:id/reset-password — "Gerar nova senha" (secretaria) ──
// Gera uma senha provisória e devolve para o admin repassar. A equipe é obrigada
// a trocá-la no próximo acesso; alunos e responsáveis podem trocar quando quiserem.
router.post('/:id/reset-password', async (req: AuthRequest, res) => {
  try {
    const target = await findManageableUser(req);
    if (!target || target.deleted_at) return res.status(404).json({ message: 'Usuário não encontrado.' });
    if (target.id === req.user!.id) {
      return res.status(400).json({ message: 'Para a sua própria senha, use "Trocar senha" no menu.' });
    }
    const password = generateTempPassword();
    await query(
      `UPDATE users SET password_hash = $1, must_change_password = $2, updated_at = NOW(),
              session_version = session_version + 1
       WHERE id = $3`,
      [await bcrypt.hash(password, 10), mustChangeOnFirstAccess(target.role), target.id]
    );
    forgetUserStatus(target.id);
    const info = await query(
      `SELECT u.name, u.email, u.profile_code, sp.internal_enrollment
       FROM users u LEFT JOIN student_profiles sp ON sp.user_id = u.id WHERE u.id = $1`,
      [target.id]
    );
    const u = info.rows[0];
    res.json({
      password,
      name: u.name,
      login: u.email || u.internal_enrollment || null,
      profileCode: u.profile_code,
      mustChange: mustChangeOnFirstAccess(target.role),
    });
  } catch (err) {
    console.error('POST /usuarios/:id/reset-password:', err);
    res.status(500).json({ message: 'Erro ao gerar nova senha.' });
  }
});

// ── POST /api/usuarios/:id/impersonate ───────────────────────
router.post('/:id/impersonate', authorize('super_admin'), async (req: AuthRequest, res) => {
  try {
    const result = await query(
      `SELECT u.id, u.name, u.email, u.role, u.school_id, u.session_version, u.active,
              s.name AS school_name,
              (s.active AND s.deleted_at IS NULL) AS school_usable
       FROM users u
       LEFT JOIN schools s ON s.id = u.school_id
       WHERE u.id = $1 AND u.deleted_at IS NULL`,
      [req.params.id]
    );
    if (!result.rows.length) return res.status(404).json({ message: 'Usuário não encontrado.' });

    const u = result.rows[0];
    if (!u.active) {
      return res.status(409).json({ message: `A conta de ${u.name} está desativada. Reative-a para acessar como este usuário.` });
    }
    if (u.school_id && !u.school_usable) {
      return res.status(409).json({ message: `A unidade "${u.school_name}" está desativada. Reative-a para acessar como este usuário.` });
    }
    const token = generateToken({
      id: u.id, email: u.email, role: u.role,
      schoolId: u.school_id, name: u.name, impersonatedBy: req.user!.id,
      sv: u.session_version, impersonatorSv: req.user!.sv,
    });

    res.json({
      token,
      user: {
        id: u.id, name: u.name, email: u.email, role: u.role,
        schoolId: u.school_id, schoolName: u.school_name,
      },
    });
  } catch (err) {
    console.error('POST /usuarios/:id/impersonate:', err);
    res.status(500).json({ message: 'Erro ao impersonar usuário.' });
  }
});

// ── Remover usuário (soft delete) ────────────────────────────
router.delete('/:id', async (req: AuthRequest, res) => {
  try {
    const target = await findManageableUser(req);
    if (!target) return res.status(404).json({ message: 'Usuário não encontrado.' });
    if (target.id === req.user!.id) {
      return res.status(400).json({ message: 'Você não pode remover a própria conta.' });
    }
    await withTransaction(async (db) => {
      await db.query(`UPDATE users SET deleted_at=NOW(), active=false WHERE id = $1`, [target.id]);
      // Aluno removido sai das turmas (notas e chamadas ficam guardadas)
      await db.query(`UPDATE class_students SET active = false WHERE student_id = $1`, [target.id]);
      // Professor removido libera as disciplinas, que ficam "sem professor" até alguém assumir
      await db.query(`UPDATE class_subjects SET teacher_id = NULL WHERE teacher_id = $1`, [target.id]);
      await db.query(`UPDATE schedule_slots SET teacher_id = NULL WHERE teacher_id = $1`, [target.id]);
      await db.query(`DELETE FROM class_teachers WHERE teacher_id = $1`, [target.id]);
    });
    forgetUserStatus(target.id);
    res.json({ message: 'Usuário desativado.' });
  } catch (err) {
    console.error('DELETE /usuarios/:id:', err);
    res.status(500).json({ message: 'Erro ao remover usuário.' });
  }
});

// ── POST /api/usuarios/:id/restaurar ─────────────────────────
// Traz de volta quem foi removido: volta a entrar com a mesma senha. As turmas não voltam
// (a remoção tira o vínculo); notas e chamadas continuam guardadas.
router.post('/:id/restaurar', authorize('super_admin'), async (req: AuthRequest, res) => {
  try {
    const target = await findManageableUser(req);
    if (!target || !target.deleted_at) return res.status(404).json({ message: 'Usuário removido não encontrado.' });

    // A matrícula interna também serve para entrar: não pode ter ido para outro aluno
    const taken = await query(
      `SELECT sp.internal_enrollment, u.name
       FROM student_profiles mine
       JOIN student_profiles sp ON UPPER(TRIM(sp.internal_enrollment)) = UPPER(TRIM(mine.internal_enrollment)) AND sp.user_id <> mine.user_id
       JOIN users u ON u.id = sp.user_id AND u.deleted_at IS NULL
       WHERE mine.user_id = $1 AND TRIM(mine.internal_enrollment) <> '' LIMIT 1`,
      [target.id]
    );
    if (taken.rows.length) {
      const { internal_enrollment, name } = taken.rows[0];
      return res.status(409).json({ message: `A matrícula ${internal_enrollment} agora é de ${name}. Mude a matrícula desse aluno antes de restaurar.` });
    }

    await query(`UPDATE users SET deleted_at = NULL, active = true, updated_at = NOW() WHERE id = $1`, [target.id]);
    forgetUserStatus(target.id);
    res.json({ message: 'Usuário restaurado.' });
  } catch (err) {
    console.error('POST /usuarios/:id/restaurar:', err);
    res.status(500).json({ message: 'Erro ao restaurar usuário.' });
  }
});

export default router;
