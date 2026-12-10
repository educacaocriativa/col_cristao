/**
 * Cria um Admin geral (super_admin). É por aqui que se cria o primeiro acesso
 * de um banco novo. Não altera nem apaga nada do que já existe.
 *
 * Uso:
 *   npm run admin:create -- --nome "Maria Silva" --email maria@escola.com.br
 *   npm run admin:create:prod -- --nome "Maria Silva" --email maria@escola.com.br
 *
 * A senha provisória aparece uma única vez; o sistema pede uma nova no 1º acesso.
 */
import bcrypt from 'bcrypt';
import { pool, query } from '../config/database';
import { generateTempPassword } from '../utils/passwords';

function option(name: string): string {
  const i = process.argv.indexOf(`--${name}`);
  const value = i >= 0 ? process.argv[i + 1] ?? '' : '';
  return value.startsWith('--') ? '' : value.trim();
}

async function main() {
  const name = option('nome');
  const email = option('email').toLowerCase();
  if (!name || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error('Uso: --nome "Nome completo" --email email@dominio');
  }

  // Inclui usuários excluídos: o e-mail deles continua ocupado.
  const existing = await query(`SELECT 1 FROM users WHERE LOWER(email) = $1`, [email]);
  if (existing.rows.length) throw new Error(`Já existe um usuário com o e-mail ${email}.`);

  const password = generateTempPassword();
  await query(
    `INSERT INTO users (name, email, password_hash, role, must_change_password)
     VALUES ($1, $2, $3, 'super_admin', true)`,
    [name, email, await bcrypt.hash(password, 10)]
  );
  console.log(`Admin geral criado.\n  E-mail: ${email}\n  Senha provisória: ${password}`);
}

main()
  .catch((err) => { console.error(`Erro: ${err.message}`); process.exitCode = 1; })
  .finally(() => pool.end());
