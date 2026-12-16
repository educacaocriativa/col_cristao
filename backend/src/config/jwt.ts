import jwt from 'jsonwebtoken';
import dotenv from 'dotenv';

dotenv.config();

/**
 * Segredo que assina os logins. Sem um valor forte, qualquer pessoa que conheça
 * o segredo poderia forjar o login de qualquer usuário, então o servidor não sobe.
 */
const WEAK_SECRETS = new Set([
  'colegio-cristao-secret-key-change-in-production',
  'colegio-cristao-mude-em-producao',
  'change_this_to_a_very_long_random_secret_in_production',
]);
const JWT_SECRET = (process.env.JWT_SECRET || '').trim();
if (JWT_SECRET.length < 32 || WEAK_SECRETS.has(JWT_SECRET)) {
  throw new Error(
    'JWT_SECRET ausente ou fraco. Defina no .env um valor aleatório com pelo menos 32 caracteres ' +
    '(veja como gerar em backend/.env.example).'
  );
}
const JWT_EXPIRES_IN = process.env.JWT_EXPIRES_IN || '8h';

export interface JWTPayload {
  id: string;
  email: string;
  role: UserRole;
  schoolId?: string;
  name: string;
  /** Preenchido quando o Admin geral está "acessando como" este usuário. */
  impersonatedBy?: string;
  /** users.session_version no momento do login; trocar a senha aumenta o número e derruba os logins antigos. */
  sv?: number;
  /** O mesmo, para a conta do Admin geral que está "acessando como". */
  impersonatorSv?: number;
}

export type UserRole =
  | 'super_admin'
  | 'admin'
  | 'pedagogico'
  | 'professor'
  | 'aluno'
  | 'pais';

export const generateToken = (payload: JWTPayload): string => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return jwt.sign(payload, JWT_SECRET, { expiresIn: JWT_EXPIRES_IN as any });
};

/** Novo token para quem trocou a própria senha: continua logado enquanto as outras sessões caem. */
export const renewToken = (user: JWTPayload, sessionVersion: number): string => generateToken({
  id: user.id, email: user.email, role: user.role, schoolId: user.schoolId, name: user.name,
  impersonatedBy: user.impersonatedBy, impersonatorSv: user.impersonatorSv, sv: sessionVersion,
});

export const verifyToken = (token: string): JWTPayload => {
  return jwt.verify(token, JWT_SECRET) as JWTPayload;
};
