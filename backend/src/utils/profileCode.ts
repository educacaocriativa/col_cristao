import type { PoolClient } from 'pg';
import { query, withTransaction } from '../config/database';

export const PROFILE_PREFIX: Record<string, string> = {
  pedagogico: 'PED',
  professor: 'PRO',
  aluno: 'ALU',
  admin: 'ADM',
};

export const prefixForRole = (role: string): string =>
  PROFILE_PREFIX[role] ?? role.toUpperCase().substring(0, 3);

/**
 * Próximo código de perfil livre (ex.: ALU26140).
 * users.profile_code é UNIQUE no sistema todo, então a sequência é global
 * por prefixo+ano — não por escola. Considera também usuários excluídos,
 * porque o código deles continua ocupando o UNIQUE.
 */
export async function nextProfileCode(prefix: string, client?: PoolClient): Promise<string> {
  const base = `${prefix}${new Date().getFullYear().toString().slice(-2)}`;
  const run = client ? client.query.bind(client) : query;
  const result = await run(
    `SELECT COALESCE(MAX(CAST(SUBSTRING(profile_code FROM $2::int) AS INTEGER)), 0) AS max_seq
       FROM users
      WHERE profile_code ~ $1`,
    [`^${base}[0-9]+$`, base.length + 1]
  );
  const seq = Number(result.rows[0].max_seq) + 1;
  return `${base}${String(seq).padStart(3, '0')}`;
}

/**
 * Gera um código livre e chama `insert(código, db)`; o insert deve usar `db`.
 *
 * Sempre roda numa transação: a do `client` recebido ou uma própria. Antes de
 * calcular o código, pega uma trava (advisory lock) por prefixo que só é
 * liberada no fim da transação — assim cadastros simultâneos do mesmo tipo
 * esperam a vez e cada um enxerga o código que o anterior gravou.
 *
 * Se mesmo assim o código colidir (ex.: gravado por um script fora deste
 * fluxo), desfaz só a tentativa (SAVEPOINT) e tenta o próximo.
 */
export async function withProfileCode<T>(
  prefix: string,
  insert: (profileCode: string, db: PoolClient) => Promise<T>,
  client?: PoolClient,
  maxAttempts = 5,
): Promise<T> {
  if (!client) return withTransaction((own) => withProfileCode(prefix, insert, own, maxAttempts));

  await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`profile_code:${prefix}`]);
  for (let attempt = 1; ; attempt++) {
    const code = await nextProfileCode(prefix, client);
    await client.query('SAVEPOINT profile_code_attempt');
    try {
      const result = await insert(code, client);
      await client.query('RELEASE SAVEPOINT profile_code_attempt');
      return result;
    } catch (err: any) {
      await client.query('ROLLBACK TO SAVEPOINT profile_code_attempt');
      if (err?.constraint === 'users_profile_code_key' && attempt < maxAttempts) continue;
      throw err;
    }
  }
}

/**
 * Senha inicial de quem tem código de perfil: CÓDIGO@3 primeiros dígitos do CPF,
 * ou CÓDIGO@CC2 quando não há CPF com pelo menos 3 dígitos.
 * O botão "Copiar senha" da tela de Unidades reproduz esta regra
 * (frontend/app/dashboard/general/unidades/page.tsx → getAdminPassword).
 */
export function initialPassword(profileCode: string, cpf?: string | null): string {
  const digits = (cpf ?? '').replace(/\D/g, '');
  return digits.length >= 3 ? `${profileCode}@${digits.substring(0, 3)}` : `${profileCode}@CC2`;
}

/**
 * Mensagem para violação de UNIQUE (código 23505) ao gravar usuários. O e-mail e o CPF de
 * quem foi removido continuam reservados: nesse caso, explica como trazer a pessoa de volta.
 */
export async function duplicateUserMessage(err: any): Promise<string> {
  const value = /=\((.+)\) /.exec(err?.detail ?? '')?.[1];
  const [label, sql] = err?.constraint === 'users_email_key'
    ? ['E-mail', `SELECT 1 FROM users WHERE email = $1 AND deleted_at IS NOT NULL`]
    : err?.constraint === 'student_profiles_cpf_key'
      ? ['CPF', `SELECT 1 FROM student_profiles sp JOIN users u ON u.id = sp.user_id WHERE sp.cpf = $1 AND u.deleted_at IS NOT NULL`]
      : [null, ''];
  if (label && value && (await query(sql, [value])).rows.length) {
    return `${label} de um usuário que foi removido. Para usar de novo, o Admin geral precisa restaurá-lo em Usuários → Removidos.`;
  }
  return uniqueViolationMessage(err);
}

function uniqueViolationMessage(err: any): string {
  switch (err?.constraint) {
    case 'users_email_key':
      return 'E-mail já cadastrado.';
    case 'student_profiles_cpf_key':
      return 'CPF já cadastrado para outro aluno.';
    case 'users_profile_code_key':
      return 'Não foi possível gerar um código de perfil único. Tente novamente.';
    default:
      return 'Registro duplicado: já existe um cadastro com esses dados.';
  }
}
