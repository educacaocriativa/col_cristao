import { Router, Response } from 'express';
import { contactProblem } from '../utils/contact';
import bcrypt from 'bcrypt';
import { query, withTransaction } from '../config/database';
import { authenticate, authorize, AuthRequest, forgetSchoolStatus } from '../middleware/auth';
import { sendWelcomeEmail } from '../config/mailer';
import { initialPassword, PROFILE_PREFIX, withProfileCode } from '../utils/profileCode';

const router = Router();

// GET / — lista escolas ativas (não excluídas)
router.get('/', authenticate, authorize('super_admin'), async (req: AuthRequest, res: Response) => {
  try {
    const result = await query(`
      SELECT s.id, s.name, s.city, s.state, s.address, s.zip_code,
             s.manager_name, s.manager_email, s.manager_whatsapp, s.manager_cpf,
             s.active, s.created_at,
             COUNT(DISTINCT CASE WHEN u.role = 'aluno'     AND u.deleted_at IS NULL THEN u.id END) AS student_count,
             COUNT(DISTINCT CASE WHEN u.role = 'professor' AND u.deleted_at IS NULL THEN u.id END) AS teacher_count,
             COUNT(DISTINCT CASE WHEN u.role = 'admin'     AND u.deleted_at IS NULL THEN u.id END) AS admin_count,
             au.admin_id, au.admin_name, au.admin_email, au.admin_profile_code, au.admin_cpf
      FROM schools s
      LEFT JOIN users u ON u.school_id = s.id
      LEFT JOIN LATERAL (
        SELECT a.id AS admin_id, a.name AS admin_name, a.email AS admin_email,
               a.profile_code AS admin_profile_code, a.cpf AS admin_cpf
        FROM users a
        WHERE a.school_id = s.id AND a.role = 'admin' AND a.deleted_at IS NULL
        ORDER BY a.created_at
        LIMIT 1
      ) au ON true
      WHERE s.deleted_at IS NULL
      GROUP BY s.id, au.admin_id, au.admin_name, au.admin_email, au.admin_profile_code, au.admin_cpf
      ORDER BY s.name
    `);
    res.json(result.rows);
  } catch (err) {
    console.error('GET /schools:', err);
    res.status(500).json({ message: 'Erro ao listar escolas.' });
  }
});

// GET /deleted — lista escolas na lixeira
router.get('/deleted', authenticate, authorize('super_admin'), async (req: AuthRequest, res: Response) => {
  try {
    const result = await query(`
      SELECT s.id, s.name, s.city, s.state, s.address, s.zip_code,
             s.manager_name, s.manager_email, s.manager_whatsapp,
             s.active, s.created_at, s.deleted_at,
             COUNT(DISTINCT CASE WHEN u.role = 'aluno'     THEN u.id END) AS student_count,
             COUNT(DISTINCT CASE WHEN u.role = 'professor' THEN u.id END) AS teacher_count,
             COUNT(DISTINCT CASE WHEN u.role = 'admin'     THEN u.id END) AS admin_count
      FROM schools s
      LEFT JOIN users u ON u.school_id = s.id
      WHERE s.deleted_at IS NOT NULL
      GROUP BY s.id
      ORDER BY s.deleted_at DESC
    `);
    res.json(result.rows);
  } catch (err) {
    console.error('GET /schools/deleted:', err);
    res.status(500).json({ message: 'Erro ao listar escolas excluídas.' });
  }
});

// Campos obrigatórios conforme schema (NOT NULL) — manter alinhado com schema.sql
const REQUIRED_SCHOOL_FIELDS: Array<{ key: string; label: string }> = [
  { key: 'name',             label: 'nome da unidade' },
  { key: 'address',          label: 'endereço' },
  { key: 'city',             label: 'cidade' },
  { key: 'state',            label: 'estado' },
  { key: 'manager_name',     label: 'nome do diretor' },
  { key: 'manager_email',    label: 'e-mail do diretor' },
  { key: 'manager_whatsapp', label: 'whatsapp do diretor' },
  { key: 'manager_cpf',      label: 'CPF do diretor' },
];

function validateSchoolPayload(s: Record<string, unknown>): string[] {
  const missing = REQUIRED_SCHOOL_FIELDS
    .filter(({ key }) => !String(s[key] ?? '').trim())
    .map(({ label }) => label);
  const state = String(s.state ?? '').trim();
  if (state && state.length !== 2) missing.push('estado deve ter 2 letras (UF)');
  return missing;
}

const cpfDigits = (v: unknown) => String(v ?? '').replace(/\D/g, '');
/** CPF do diretor sempre no mesmo formato (000.000.000-00): assim um repetido é reconhecido. */
const formatCpf = (v: unknown) => cpfDigits(v).replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4');

/** E-mail, nome, WhatsApp e CPF do diretor e, na importação, do administrador. */
function schoolContactProblem(s: Record<string, unknown>): string | null {
  return contactProblem({ name: s.manager_name, email: s.manager_email, whatsapp: s.manager_whatsapp }, ' do diretor')
    ?? contactProblem({ name: s.admin_name, email: s.admin_email }, ' do administrador')
    ?? (String(s.manager_cpf ?? '').trim() && cpfDigits(s.manager_cpf).length !== 11 ? 'CPF do diretor inválido (use 11 dígitos).' : null)
    ?? (String(s.name ?? '').trim().length > 255 ? 'O nome da unidade pode ter no máximo 255 caracteres.' : null);
}

function translateUniqueError(detail: string | undefined): string {
  const d = detail ?? '';
  if (d.includes('manager_email')) return 'E-mail do diretor já está em uso.';
  if (d.includes('manager_cpf'))   return 'CPF do diretor já está em uso.';
  if (d.includes('email'))         return 'E-mail já cadastrado.';
  return 'Registro duplicado.';
}

// POST / — cria uma nova escola
router.post('/', authenticate, authorize('super_admin'), async (req: AuthRequest, res: Response) => {
  try {
    const {
      name,
      address,
      city,
      state,
      zip_code,
      manager_name,
      manager_email,
      manager_whatsapp,
      manager_cpf,
    } = req.body;

    const missing = validateSchoolPayload(req.body);
    if (missing.length > 0) {
      return res.status(400).json({ message: `Campos obrigatórios ausentes: ${missing.join(', ')}.` });
    }
    const problem = schoolContactProblem(req.body);
    if (problem) return res.status(400).json({ message: problem });

    const result = await query(
      `INSERT INTO schools (name, address, city, state, zip_code, manager_name, manager_email, manager_whatsapp, manager_cpf)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       RETURNING id`,
      [
        name.trim(),
        address.trim(),
        city.trim(),
        state.trim().toUpperCase(),
        zip_code?.trim() || null,
        manager_name.trim(),
        manager_email.toLowerCase().trim(),
        manager_whatsapp.trim(),
        formatCpf(manager_cpf),
      ]
    );

    res.status(201).json({ id: result.rows[0].id });
  } catch (err: any) {
    if (err.code === '23505') {
      return res.status(409).json({ message: translateUniqueError(err.detail) });
    }
    console.error('POST /schools:', err);
    res.status(500).json({ message: 'Erro ao criar escola.' });
  }
});

// POST /import — importa múltiplas escolas em lote (CSV)
router.post('/import', authenticate, authorize('super_admin'), async (req: AuthRequest, res: Response) => {
  try {
    const { schools: schoolsData } = req.body;
    if (!Array.isArray(schoolsData) || schoolsData.length === 0) {
      return res.status(400).json({ message: 'Nenhuma escola para importar.' });
    }

    type ImportResult = { row: number; name: string; success: boolean; error?: string };
    const results: ImportResult[] = [];

    for (let i = 0; i < schoolsData.length; i++) {
      const s = schoolsData[i];
      const rowNum = i + 1;

      const missing = validateSchoolPayload(s);
      if (missing.length > 0) {
        results.push({
          row: rowNum,
          name: s.name || `Linha ${rowNum}`,
          success: false,
          error: `Campos obrigatórios ausentes: ${missing.join(', ')}.`,
        });
        continue;
      }
      const problem = schoolContactProblem(s);
      if (problem) {
        results.push({ row: rowNum, name: String(s.name).trim().slice(0, 80), success: false, error: problem });
        continue;
      }

      // CPF guardado só com os números, como nos outros cadastros de usuário
      const adminCpf = String(s.admin_cpf ?? '').replace(/\D/g, '');
      if (String(s.admin_cpf ?? '').trim() && adminCpf.length !== 11) {
        results.push({ row: rowNum, name: String(s.name).trim().slice(0, 80), success: false, error: 'CPF do administrador inválido (use 11 dígitos).' });
        continue;
      }

      try {
        // Escola e admin numa transação só: se o admin falhar, a escola
        // também não fica criada (e a linha pode ser reimportada).
        const admin = await withTransaction(async (client) => {
          const schoolRes = await client.query(
            `INSERT INTO schools (name, address, city, state, zip_code, manager_name, manager_email, manager_whatsapp, manager_cpf)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
            [
              s.name.trim(),
              s.address.trim(),
              s.city.trim(),
              s.state.trim().toUpperCase(),
              s.zip_code?.trim() || null,
              s.manager_name.trim(),
              s.manager_email.toLowerCase().trim(),
              s.manager_whatsapp.trim(),
              formatCpf(s.manager_cpf),
            ]
          );
          const schoolId = schoolRes.rows[0].id;

          if (!(s.admin_name?.trim() && s.admin_email?.trim())) return null;

          return withProfileCode(PROFILE_PREFIX.admin, async (profileCode) => {
            const finalPassword = initialPassword(profileCode, adminCpf);
            const hash = await bcrypt.hash(finalPassword, 10);
            await client.query(
              `INSERT INTO users (school_id, name, email, password_hash, role, cpf, profile_code, must_change_password)
               VALUES ($1,$2,$3,$4,'admin',$5,$6,true)`,
              [schoolId, s.admin_name.trim(), s.admin_email.toLowerCase().trim(), hash, adminCpf || null, profileCode]
            );
            return { profileCode, finalPassword };
          }, client);
        });

        // E-mail só depois de gravar, para não avisar de um cadastro desfeito
        if (admin) {
          sendWelcomeEmail({
            to: s.admin_email.toLowerCase().trim(),
            name: s.admin_name.trim(),
            profileCode: admin.profileCode,
            password: admin.finalPassword,
            role: 'admin',
          }).catch(() => {});
        }

        results.push({ row: rowNum, name: s.name.trim(), success: true });
      } catch (err: any) {
        const msg = err.code === '23505' ? translateUniqueError(err.detail) : 'Erro ao criar escola.';
        results.push({ row: rowNum, name: s.name || `Linha ${rowNum}`, success: false, error: msg });
      }
    }

    const successCount = results.filter((r) => r.success).length;
    res.status(207).json({ results, successCount, totalCount: schoolsData.length });
  } catch (err) {
    console.error('POST /schools/import:', err);
    res.status(500).json({ message: 'Erro na importação.' });
  }
});

// PUT /:id — atualiza uma escola existente
router.put('/:id', authenticate, authorize('super_admin'), async (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params;
    const {
      name,
      address,
      city,
      state,
      zip_code,
      manager_name,
      manager_email,
      manager_whatsapp,
      manager_cpf,
    } = req.body;

    // Campo obrigatório enviado vazio é recusado — antes ele era gravado por
    // cima do valor atual (foi assim que o CPF do diretor sumia ao editar).
    const blank = REQUIRED_SCHOOL_FIELDS
      .filter(({ key }) => req.body[key] !== undefined && !String(req.body[key] ?? '').trim())
      .map(({ label }) => label);
    if (blank.length > 0) {
      return res.status(400).json({ message: `Campos obrigatórios não podem ficar vazios: ${blank.join(', ')}.` });
    }
    if (state !== undefined && String(state).trim().length !== 2) {
      return res.status(400).json({ message: 'Estado deve ter 2 letras (UF).' });
    }
    const problem = schoolContactProblem(req.body);
    if (problem) return res.status(400).json({ message: problem });

    const fields: string[] = [];
    const values: any[] = [];
    let paramIndex = 1;
    const set = (column: string, value: unknown) => {
      fields.push(`${column} = $${paramIndex++}`);
      values.push(value);
    };

    // Mesma normalização da criação (POST /)
    if (name !== undefined)             set('name', String(name).trim());
    if (address !== undefined)          set('address', String(address).trim());
    if (city !== undefined)             set('city', String(city).trim());
    if (state !== undefined)            set('state', String(state).trim().toUpperCase());
    if (zip_code !== undefined)         set('zip_code', String(zip_code ?? '').trim() || null);
    if (manager_name !== undefined)     set('manager_name', String(manager_name).trim());
    if (manager_email !== undefined)    set('manager_email', String(manager_email).toLowerCase().trim());
    if (manager_whatsapp !== undefined) set('manager_whatsapp', String(manager_whatsapp).trim());
    if (manager_cpf !== undefined)      set('manager_cpf', formatCpf(manager_cpf));

    if (fields.length === 0) {
      return res.status(400).json({ message: 'Nenhum campo para atualizar.' });
    }

    values.push(id);
    const result = await query(
      `UPDATE schools SET ${fields.join(', ')} WHERE id = $${paramIndex}`,
      values
    );
    if (result.rowCount === 0) {
      return res.status(404).json({ message: 'Unidade não encontrada.' });
    }

    res.json({ message: 'Escola atualizada com sucesso.' });
  } catch (err: any) {
    if (err.code === '23505') {
      return res.status(409).json({ message: translateUniqueError(err.detail) });
    }
    console.error('PUT /schools/:id:', err);
    res.status(500).json({ message: 'Erro ao atualizar escola.' });
  }
});

// PUT /:id/deactivate — desativa a escola: todos os usuários dela perdem o acesso
router.put('/:id/deactivate', authenticate, authorize('super_admin'), async (req: AuthRequest, res: Response) => {
  try {
    await query('UPDATE schools SET active = false WHERE id = $1', [req.params.id]);
    forgetSchoolStatus(req.params.id as string);
    res.json({ message: 'Escola desativada com sucesso.' });
  } catch (err) {
    console.error('PUT /schools/:id/deactivate:', err);
    res.status(500).json({ message: 'Erro ao desativar escola.' });
  }
});

// PUT /:id/activate — reativa uma escola desativada (a que está na lixeira volta por /restore)
router.put('/:id/activate', authenticate, authorize('super_admin'), async (req: AuthRequest, res: Response) => {
  try {
    const result = await query(
      'UPDATE schools SET active = true WHERE id = $1 AND deleted_at IS NULL',
      [req.params.id]
    );
    if (result.rowCount === 0) {
      return res.status(404).json({ message: 'Unidade não encontrada (se estiver na lixeira, use Restaurar).' });
    }
    forgetSchoolStatus(req.params.id as string);
    res.json({ message: 'Escola reativada com sucesso.' });
  } catch (err) {
    console.error('PUT /schools/:id/activate:', err);
    res.status(500).json({ message: 'Erro ao reativar escola.' });
  }
});

// DELETE /:id — move para lixeira (soft delete com deleted_at)
router.delete('/:id', authenticate, authorize('super_admin'), async (req: AuthRequest, res: Response) => {
  try {
    await query(
      `UPDATE schools SET deleted_at = NOW(), active = false WHERE id = $1`,
      [req.params.id]
    );
    forgetSchoolStatus(req.params.id as string);
    res.json({ message: 'Escola movida para a lixeira.' });
  } catch (err) {
    console.error('DELETE /schools/:id:', err);
    res.status(500).json({ message: 'Erro ao excluir escola.' });
  }
});

// PUT /:id/restore — restaura escola da lixeira
router.put('/:id/restore', authenticate, authorize('super_admin'), async (req: AuthRequest, res: Response) => {
  try {
    await query(
      `UPDATE schools SET deleted_at = NULL, active = true WHERE id = $1`,
      [req.params.id]
    );
    forgetSchoolStatus(req.params.id as string);
    res.json({ message: 'Escola restaurada com sucesso.' });
  } catch (err) {
    console.error('PUT /schools/:id/restore:', err);
    res.status(500).json({ message: 'Erro ao restaurar escola.' });
  }
});

// GET /grade-levels — lista todos os anos/séries disponíveis
router.get('/grade-levels', authenticate, async (_req: AuthRequest, res: Response) => {
  try {
    const result = await query(
      `SELECT id, name, order_index, segment FROM grade_levels ORDER BY order_index`
    );
    res.json(result.rows);
  } catch (err) {
    console.error('GET /grade-levels:', err);
    res.status(500).json({ message: 'Erro ao listar anos escolares.' });
  }
});

export default router;
