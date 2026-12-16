import { Request, Response } from 'express';
import bcrypt from 'bcrypt';
import { query } from '../config/database';
import { generateToken, JWTPayload, renewToken, UserRole } from '../config/jwt';
import { SCHOOL_INACTIVE_CODE, SCHOOL_INACTIVE_MESSAGE, forgetUserStatus } from '../middleware/auth';
import { clearLoginFailures, loginBlockedFor, passwordProblem, registerLoginFailure } from '../utils/passwords';

export const login = async (req: Request, res: Response): Promise<void> => {
  const { email, password } = req.body;

  if (!email || !password) {
    res.status(400).json({ message: 'Informe o e-mail (ou matrícula) e a senha.' });
    return;
  }

  try {
    const identifier = String(email).trim();
    const emailIdentifier = identifier.toLowerCase();

    // Muitas tentativas erradas seguidas: bloqueia por um tempo
    const attemptKey = `${req.ip}|${emailIdentifier}`;
    const blockedMin = loginBlockedFor(attemptKey);
    if (blockedMin > 0) {
      res.status(429).json({ message: `Muitas tentativas erradas. Tente de novo em ${blockedMin} minuto${blockedMin > 1 ? 's' : ''}.` });
      return;
    }

    const result = await query(
      `SELECT u.id, u.name, u.email, u.password_hash, u.role, u.school_id, u.active, u.must_change_password, u.session_version,
              s.name AS school_name,
              (s.active AND s.deleted_at IS NULL) AS school_usable,
              sp.internal_enrollment
         FROM users u
         LEFT JOIN schools s ON u.school_id = s.id
         LEFT JOIN student_profiles sp ON sp.user_id = u.id
        WHERE LOWER(u.email) = $1
           OR (u.role = 'aluno' AND UPPER(TRIM(sp.internal_enrollment)) = UPPER(TRIM($2)))`,
      [emailIdentifier, identifier]
    );

    if (result.rows.length === 0) {
      registerLoginFailure(attemptKey);
      res.status(401).json({ message: 'E-mail ou senha incorretos.' });
      return;
    }

    const activeUsers = result.rows.filter((row) => row.active);
    if (activeUsers.length === 0) {
      res.status(403).json({ message: 'Sua conta está desativada. Entre em contato com a secretaria da sua unidade.' });
      return;
    }

    let user = null;
    for (const candidate of activeUsers) {
      const isValidPassword = await bcrypt.compare(password, candidate.password_hash);
      if (isValidPassword) {
        user = candidate;
        break;
      }
    }

    if (!user) {
      registerLoginFailure(attemptKey);
      res.status(401).json({ message: 'E-mail ou senha incorretos.' });
      return;
    }
    clearLoginFailures(attemptKey);

    // Unidade desativada ou na lixeira: ninguém dela entra (checado só depois
    // da senha, para não revelar o status da unidade a quem errou a senha).
    if (user.school_id && !user.school_usable) {
      res.status(403).json({ message: SCHOOL_INACTIVE_MESSAGE, code: SCHOOL_INACTIVE_CODE });
      return;
    }

    const token = generateToken({
      id: user.id,
      email: user.email || identifier,
      role: user.role as UserRole,
      schoolId: user.school_id,
      name: user.name,
      sv: user.session_version,
    });

    await query(
      'UPDATE users SET last_login = NOW() WHERE id = $1',
      [user.id]
    );

    res.json({
      token,
      user: {
        id: user.id,
        name: user.name,
        email: user.email || '',
        role: user.role,
        schoolId: user.school_id,
        schoolName: user.school_name,
        mustChangePassword: user.must_change_password === true,
      },
    });
  } catch (error) {
    console.error('Login error:', error);
    res.status(500).json({ message: 'Erro interno do servidor.' });
  }
};

export const me = async (req: Request & { user?: { id: string } }, res: Response): Promise<void> => {
  try {
    const result = await query(
      `SELECT u.id, u.name, COALESCE(u.email, '') AS email, u.role, u.school_id, s.name as school_name,
              u.must_change_password
       FROM users u
       LEFT JOIN schools s ON u.school_id = s.id
       WHERE u.id = $1`,
      [req.user?.id]
    );

    if (result.rows.length === 0) {
      res.status(404).json({ message: 'Usuário não encontrado.' });
      return;
    }

    res.json(result.rows[0]);
  } catch (error) {
    console.error('Me error:', error);
    res.status(500).json({ message: 'Erro interno do servidor.' });
  }
};

// ── POST /api/auth/change-password — o próprio usuário troca a senha ──
export const changePassword = async (req: Request & { user?: JWTPayload }, res: Response): Promise<void> => {
  try {
    if (req.user?.impersonatedBy) {
      res.status(403).json({ message: 'Ao acessar como outro usuário não é possível trocar a senha dele.' });
      return;
    }
    const { current_password, new_password } = req.body ?? {};
    if (!current_password || !new_password) {
      res.status(400).json({ message: 'Informe a senha atual e a nova senha.' });
      return;
    }
    const problem = passwordProblem(new_password);
    if (problem) { res.status(400).json({ message: problem }); return; }
    if (current_password === new_password) {
      res.status(400).json({ message: 'A nova senha precisa ser diferente da atual.' });
      return;
    }

    const r = await query(`SELECT password_hash FROM users WHERE id = $1 AND deleted_at IS NULL`, [req.user!.id]);
    if (!r.rows.length) { res.status(404).json({ message: 'Usuário não encontrado.' }); return; }
    if (!(await bcrypt.compare(String(current_password), r.rows[0].password_hash))) {
      res.status(400).json({ message: 'A senha atual está incorreta.' });
      return;
    }

    const hash = await bcrypt.hash(String(new_password), 10);
    const updated = await query(
      `UPDATE users SET password_hash = $1, must_change_password = false, password_changed_at = NOW(), updated_at = NOW(),
              session_version = session_version + 1
       WHERE id = $2 RETURNING session_version`,
      [hash, req.user!.id]
    );
    forgetUserStatus(req.user!.id);
    // As outras sessões caem; esta continua com o token novo
    res.json({
      message: 'Senha alterada com sucesso.',
      token: renewToken(req.user!, updated.rows[0].session_version),
    });
  } catch (error) {
    console.error('Change password error:', error);
    res.status(500).json({ message: 'Erro ao trocar a senha.' });
  }
};
