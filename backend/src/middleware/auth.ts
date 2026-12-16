import { Request, Response, NextFunction } from 'express';
import { verifyToken, JWTPayload, UserRole } from '../config/jwt';
import { query } from '../config/database';

export interface AuthRequest extends Request {
  user?: JWTPayload;
}

// ── Unidade desativada/excluída bloqueia o acesso de todos os seus usuários ──
// Checado a cada requisição (não só no login), para valer também para quem já
// estava logado. O status fica em cache por pouco tempo para não consultar o
// banco a cada chamada; as rotas que mudam o status limpam o cache na hora.

export const SCHOOL_INACTIVE_CODE = 'SCHOOL_INACTIVE';
export const SCHOOL_INACTIVE_MESSAGE =
  'Sua unidade está desativada. Entre em contato com a direção da rede.';

const SCHOOL_STATUS_TTL_MS = 30_000;
const schoolStatusCache = new Map<string, { usable: boolean; checkedAt: number }>();

/** A unidade existe, está ativa e não está na lixeira? */
export async function isSchoolUsable(schoolId: string): Promise<boolean> {
  const cached = schoolStatusCache.get(schoolId);
  if (cached && Date.now() - cached.checkedAt < SCHOOL_STATUS_TTL_MS) return cached.usable;

  const result = await query(
    `SELECT active AND deleted_at IS NULL AS usable FROM schools WHERE id = $1`,
    [schoolId]
  );
  const usable = result.rows[0]?.usable === true;
  schoolStatusCache.set(schoolId, { usable, checkedAt: Date.now() });
  return usable;
}

/** Chamar sempre que o status de uma unidade mudar (desativar, reativar, excluir, restaurar). */
export function forgetSchoolStatus(schoolId: string): void {
  schoolStatusCache.delete(schoolId);
}

// ── Usuário desativado/excluído perde o acesso na hora (mesmo já logado) ──
export const ACCOUNT_INACTIVE_CODE = 'ACCOUNT_INACTIVE';
export const ACCOUNT_INACTIVE_MESSAGE =
  'Sua conta está desativada. Entre em contato com o administrador.';

// ── Equipe com senha inicial precisa trocá-la antes de usar o sistema ──
export const PASSWORD_CHANGE_CODE = 'PASSWORD_CHANGE_REQUIRED';
export const PASSWORD_CHANGE_MESSAGE = 'Troque sua senha inicial para continuar.';

interface UserStatus { usable: boolean; mustChange: boolean; sessionVersion: number }
const userStatusCache = new Map<string, UserStatus & { checkedAt: number }>();
// Aumenta a cada forgetUserStatus: uma consulta que começou antes não volta para o cache
let statusEpoch = 0;

async function getUserStatus(userId: string): Promise<UserStatus> {
  const cached = userStatusCache.get(userId);
  if (cached && Date.now() - cached.checkedAt < SCHOOL_STATUS_TTL_MS) return cached;

  const epoch = statusEpoch;
  const result = await query(
    `SELECT active AND deleted_at IS NULL AS usable, must_change_password, session_version FROM users WHERE id = $1`,
    [userId]
  );
  const status = {
    usable: result.rows[0]?.usable === true,
    mustChange: result.rows[0]?.must_change_password === true,
    sessionVersion: Number(result.rows[0]?.session_version ?? 0),
  };
  if (epoch === statusEpoch) userStatusCache.set(userId, { ...status, checkedAt: Date.now() });
  return status;
}

/** O usuário existe, está ativo e não foi excluído? */
export async function isUserUsable(userId: string): Promise<boolean> {
  return (await getUserStatus(userId)).usable;
}

/** Chamar sempre que um usuário for desativado, reativado, excluído ou trocar/resetar a senha. */
export function forgetUserStatus(userId: string): void {
  statusEpoch++;
  userStatusCache.delete(userId);
}

/** Logins de antes desta regra não têm o número: valem como 0, o valor inicial da coluna. */
async function isSessionCurrent(userId: string, tokenVersion: number | undefined): Promise<boolean> {
  return (await getUserStatus(userId)).sessionVersion === (tokenVersion ?? 0);
}

async function admitUser(user: JWTPayload, req: AuthRequest, res: Response, next: NextFunction) {
  try {
    if (user.schoolId && !(await isSchoolUsable(user.schoolId))) {
      res.status(403).json({ message: SCHOOL_INACTIVE_MESSAGE, code: SCHOOL_INACTIVE_CODE });
      return;
    }
    if (user.id) {
      const status = await getUserStatus(user.id);
      if (!status.usable) {
        res.status(403).json({ message: ACCOUNT_INACTIVE_MESSAGE, code: ACCOUNT_INACTIVE_CODE });
        return;
      }
      // A senha foi trocada depois deste login (a do usuário ou a do Admin geral que o acessa)
      if (!(await isSessionCurrent(user.id, user.sv))
          || (user.impersonatedBy && !(await isSessionCurrent(user.impersonatedBy, user.impersonatorSv)))) {
        res.status(401).json({ message: 'Sua sessão foi encerrada. Entre de novo.', code: 'TOKEN_INVALID' });
        return;
      }
      // Só as rotas de /api/auth (trocar senha, /me) ficam liberadas até a troca.
      // "Acessar como" do Admin geral não é bloqueado.
      if (status.mustChange && !user.impersonatedBy && !req.originalUrl.startsWith('/api/auth/')) {
        res.status(403).json({ message: PASSWORD_CHANGE_MESSAGE, code: PASSWORD_CHANGE_CODE });
        return;
      }
    }
  } catch (err) {
    console.error('Verificação de unidade:', err);
    res.status(503).json({ message: 'Não foi possível verificar o acesso. Tente novamente.' });
    return;
  }
  req.user = user;
  next();
}

export const authenticate = async (req: AuthRequest, res: Response, next: NextFunction): Promise<void> => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ message: 'Token de acesso não fornecido.' });
    return;
  }

  let user: JWTPayload;
  try {
    user = verifyToken(authHeader.split(' ')[1]);
  } catch {
    res.status(401).json({ message: 'Sua sessão expirou. Entre de novo.', code: 'TOKEN_INVALID' });
    return;
  }
  await admitUser(user, req, res, next);
};

/** Para downloads abertos em nova aba/<iframe>: aceita o token no header ou em ?token=. */
export const authenticateFile = async (req: AuthRequest, res: Response, next: NextFunction): Promise<void> => {
  const header = req.headers.authorization;
  const headerToken = header?.startsWith('Bearer ') ? header.split(' ')[1] : null;
  const queryToken = typeof req.query.token === 'string' ? req.query.token : null;
  const token = headerToken || queryToken;
  if (!token) {
    res.status(401).json({ message: 'Token de acesso não fornecido.' });
    return;
  }

  let user: JWTPayload;
  try {
    user = verifyToken(token);
  } catch {
    res.status(401).json({ message: 'Sua sessão expirou. Entre de novo.', code: 'TOKEN_INVALID' });
    return;
  }
  await admitUser(user, req, res, next);
};

export const authorize = (...roles: UserRole[]) => {
  return (req: AuthRequest, res: Response, next: NextFunction): void => {
    if (!req.user || !roles.includes(req.user.role)) {
      res.status(403).json({ message: 'Acesso negado. Permissão insuficiente.' });
      return;
    }
    next();
  };
};
