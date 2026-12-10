import { randomInt } from 'crypto';

/** Perfis da equipe: precisam trocar a senha inicial no primeiro acesso. */
export const STAFF_ROLES = ['super_admin', 'admin', 'pedagogico', 'professor'];
export const isStaffRole = (role: string) => STAFF_ROLES.includes(role);

/**
 * Perfis que recebem uma senha inicial previsível e precisam criar uma senha
 * própria no primeiro acesso: a equipe e os alunos.
 */
export const mustChangeOnFirstAccess = (role: string) => isStaffRole(role) || role === 'aluno';

/** Regra da senha escolhida pelo usuário. Devolve a mensagem de erro, ou null se estiver ok. */
export function passwordProblem(pw: unknown): string | null {
  if (typeof pw !== 'string' || pw.length < 8) return 'A nova senha precisa ter pelo menos 8 caracteres.';
  if (pw.length > 72) return 'A nova senha pode ter no máximo 72 caracteres.';
  if (!/[A-Za-zÀ-ÿ]/.test(pw) || !/\d/.test(pw)) return 'A nova senha precisa ter letras e números.';
  return null;
}

/**
 * Senha provisória gerada pela secretaria ("Gerar nova senha"): fácil de ditar,
 * sem caracteres parecidos (0/O, 1/l/I). Ex.: "Kr7m-4Tqz".
 */
export function generateTempPassword(): string {
  const letters = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ';
  const digits = '23456789';
  const pick = (s: string) => s[randomInt(s.length)];
  const part = () => pick(letters) + pick(letters) + pick(digits) + pick(letters);
  return `${part()}-${part()}`;
}

// ── Limite de tentativas de login ──
// 5 erros seguidos para o mesmo login, do mesmo IP, bloqueiam por 15 minutos.
const MAX_FAILS = 5;
const BLOCK_MS = 15 * 60_000;
const attempts = new Map<string, { fails: number; blockedUntil: number; lastAt: number }>();

export function loginBlockedFor(key: string): number {
  const a = attempts.get(key);
  if (!a || a.blockedUntil <= Date.now()) return 0;
  return Math.ceil((a.blockedUntil - Date.now()) / 60_000);
}

export function registerLoginFailure(key: string): void {
  const now = Date.now();
  const a = attempts.get(key);
  // erros antigos (mais de 15 min) não acumulam
  const fails = a && now - a.lastAt < BLOCK_MS ? a.fails + 1 : 1;
  attempts.set(key, { fails, lastAt: now, blockedUntil: fails >= MAX_FAILS ? now + BLOCK_MS : 0 });
  if (attempts.size > 10_000) {
    for (const [k, v] of attempts) if (now - v.lastAt > BLOCK_MS) attempts.delete(k);
  }
}

export function clearLoginFailures(key: string): void {
  attempts.delete(key);
}
