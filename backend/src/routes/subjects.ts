import { Router } from 'express';
import { query } from '../config/database';
import { authenticate, authorize, AuthRequest } from '../middleware/auth';
import { subjectStyle } from '../utils/subjectStyle';

const router = Router();
router.use(authenticate, authorize('super_admin', 'admin'));

// GET / — lista disciplinas (super_admin: todas; admin: só da sua escola)
router.get('/', async (req: AuthRequest, res) => {
  try {
    const { role, schoolId } = req.user!;
    const { school_id } = req.query;

    const { include_inactive } = req.query;
    const params: unknown[] = [];
    const where: string[] = include_inactive === 'true' ? [] : ['sub.active = true'];

    if (role === 'super_admin' && school_id) {
      params.push(school_id); where.push(`sub.school_id = $${params.length}`);
    } else if (role !== 'super_admin') {
      params.push(schoolId); where.push(`sub.school_id = $${params.length}`);
    }

    const result = await query(
      `SELECT sub.id, sub.name, sub.code, sub.color, sub.icon, sub.active, sub.created_at,
              s.name AS school_name, sub.school_id,
              -- Turmas ativas que usam a disciplina: aviso antes de desativar
              ARRAY(SELECT DISTINCT c.full_name::text FROM class_subjects cs JOIN classes c ON c.id = cs.class_id AND c.active = true
                    WHERE cs.subject_id = sub.id ORDER BY 1) AS used_in
       FROM subjects sub
       JOIN schools s ON s.id = sub.school_id
       WHERE ${where.length ? where.join(' AND ') : 'TRUE'}
       ORDER BY s.name, sub.name`,
      params
    );
    res.json(result.rows);
  } catch (err) {
    console.error('GET /subjects:', err);
    res.status(500).json({ message: 'Erro ao listar disciplinas.' });
  }
});

// Disciplina repetida na mesma unidade: mesmo nome (sem diferenciar
// maiúsculas/espaços) ou mesmo código. Devolve a mensagem de erro, ou null.
async function duplicateSubjectMessage(
  schoolId: string, name: string | null, code: string | null, excludeId?: string
): Promise<string | null> {
  const checks: Array<[string, string, string]> = [];
  if (name) checks.push(['LOWER(TRIM(name)) = LOWER(TRIM($2))', name, 'nome']);
  if (code) checks.push(['UPPER(TRIM(code)) = UPPER(TRIM($2))', code, 'código']);
  for (const [cond, value, label] of checks) {
    const r = await query(
      `SELECT name, active FROM subjects
       WHERE school_id = $1 AND ${cond} AND ($3::uuid IS NULL OR id <> $3::uuid)
       ORDER BY active DESC LIMIT 1`,
      [schoolId, value, excludeId ?? null]
    );
    const found = r.rows[0];
    if (found) {
      return found.active
        ? `Já existe a disciplina "${found.name}" com esse ${label} nesta unidade.`
        : `Já existe a disciplina "${found.name}" com esse ${label}, mas está desativada. Reative-a em "disciplinas desativadas".`;
    }
  }
  return null;
}

// Admin só mexe em disciplina da própria unidade
async function findSubjectFor(req: AuthRequest) {
  const r = await query(`SELECT id, school_id, name, code FROM subjects WHERE id = $1`, [req.params.id]);
  const sub = r.rows[0];
  if (!sub) return null;
  if (req.user!.role !== 'super_admin' && sub.school_id !== req.user!.schoolId) return null;
  return sub as { id: string; school_id: string; name: string; code: string | null };
}

/** Limites das colunas (nome 150, código 20): mensagem clara em vez de erro 500. */
function subjectLengthProblem(name: unknown, code: unknown): string | null {
  if (typeof name === 'string' && name.trim().length > 150) return 'O nome da disciplina pode ter no máximo 150 caracteres.';
  if (typeof code === 'string' && code.trim().length > 20) return 'O código da disciplina pode ter no máximo 20 caracteres.';
  return null;
}

// POST / — cria disciplina
router.post('/', async (req: AuthRequest, res) => {
  try {
    const { role, schoolId } = req.user!;
    const { name, code, color, icon, school_id } = req.body;

    const targetSchool = role === 'super_admin' ? (school_id || schoolId) : schoolId;
    if (!name?.trim()) return res.status(400).json({ message: 'Nome é obrigatório.' });
    const tooLong = subjectLengthProblem(name, code);
    if (tooLong) return res.status(400).json({ message: tooLong });
    if (!targetSchool) return res.status(400).json({ message: 'Unidade não informada.' });

    const dup = await duplicateSubjectMessage(targetSchool, name.trim(), code?.trim() || null);
    if (dup) return res.status(409).json({ message: dup });

    const result = await query(
      `INSERT INTO subjects (school_id, name, code, color, icon)
       VALUES ($1,$2,$3,$4,$5) RETURNING id`,
      [targetSchool, name.trim(), code?.trim() || null, color || subjectStyle(name).color, icon || subjectStyle(name).icon]
    );
    res.status(201).json({ id: result.rows[0].id });
  } catch (err) {
    console.error('POST /subjects:', err);
    res.status(500).json({ message: 'Erro ao criar disciplina.' });
  }
});

// PUT /:id
router.put('/:id', async (req: AuthRequest, res) => {
  try {
    const sub = await findSubjectFor(req);
    if (!sub) return res.status(404).json({ message: 'Disciplina não encontrada.' });

    const { name, code, color, icon, active } = req.body;
    if (name !== undefined && !String(name ?? '').trim()) {
      return res.status(400).json({ message: 'O nome da disciplina não pode ficar vazio.' });
    }
    const tooLong = subjectLengthProblem(name, code);
    if (tooLong) return res.status(400).json({ message: tooLong });

    const newName = name !== undefined ? String(name).trim() : null;
    const newCode = code !== undefined ? (code?.trim() || null) : null;
    // Só confere repetição do que mudou (dados antigos repetidos continuam editáveis)
    const nameChanged = newName !== null && newName.toLowerCase() !== sub.name.trim().toLowerCase();
    const codeChanged = newCode !== null && newCode.toUpperCase() !== (sub.code ?? '').trim().toUpperCase();
    const dup = await duplicateSubjectMessage(
      sub.school_id, nameChanged ? newName : null, codeChanged ? newCode : null, sub.id
    );
    if (dup) return res.status(409).json({ message: dup });

    // Reativar: não pode haver outra ativa com o mesmo nome
    if (active === true) {
      const clash = await query(
        `SELECT 1 FROM subjects WHERE school_id = $1 AND id <> $2 AND active = true
           AND LOWER(TRIM(name)) = LOWER(TRIM($3)) LIMIT 1`,
        [sub.school_id, sub.id, newName ?? sub.name]
      );
      if (clash.rows.length) {
        return res.status(409).json({ message: `Já existe outra disciplina ativa chamada "${newName ?? sub.name}".` });
      }
    }

    const fields: string[] = [];
    const vals: unknown[] = [];
    if (name   !== undefined) { vals.push(newName);               fields.push(`name=$${vals.length}`); }
    if (code   !== undefined) { vals.push(code?.trim() || null);  fields.push(`code=$${vals.length}`); }
    if (color  !== undefined) { vals.push(color);                 fields.push(`color=$${vals.length}`); }
    if (icon   !== undefined) { vals.push(icon);                  fields.push(`icon=$${vals.length}`); }
    if (active !== undefined) { vals.push(active);                fields.push(`active=$${vals.length}`); }

    if (!fields.length) return res.status(400).json({ message: 'Nada a atualizar.' });

    vals.push(sub.id);
    await query(`UPDATE subjects SET ${fields.join(',')} WHERE id=$${vals.length}`, vals);
    res.json({ message: 'Atualizado.' });
  } catch (err) {
    console.error('PUT /subjects/:id:', err);
    res.status(500).json({ message: 'Erro ao atualizar disciplina.' });
  }
});

// Desativar (soft delete)
router.delete('/:id', async (req: AuthRequest, res) => {
  try {
    const sub = await findSubjectFor(req);
    if (!sub) return res.status(404).json({ message: 'Disciplina não encontrada.' });
    await query(`UPDATE subjects SET active=false WHERE id=$1`, [sub.id]);
    res.json({ message: 'Disciplina desativada.' });
  } catch (err) {
    console.error('DELETE /subjects/:id:', err);
    res.status(500).json({ message: 'Erro ao remover disciplina.' });
  }
});

export default router;
