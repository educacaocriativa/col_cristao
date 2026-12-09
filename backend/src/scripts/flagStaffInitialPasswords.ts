/**
 * Marca "trocar senha no próximo acesso" para a equipe (admin, coordenação,
 * professor) que ainda usa uma senha inicial/previsível:
 *   - CÓDIGO@3 primeiros dígitos do CPF  (ou CÓDIGO@CC2 sem CPF)
 *   - Colegio@2025 (padrão antigo)
 *   - início do e-mail + 3 primeiros dígitos do CPF (scripts/resetTeacherPasswordsFromEmailCpf)
 *
 * Ninguém perde o acesso: a pessoa entra com a senha de sempre e o sistema
 * pede uma senha nova antes de continuar.
 *
 * Uso:
 *   npm run staff:flag-initial-passwords:preview   (só lista)
 *   npm run staff:flag-initial-passwords           (aplica)
 */
import bcrypt from 'bcryptjs';
import { pool, query } from '../config/database';
import { initialPassword } from '../utils/profileCode';

type Row = { id: string; name: string; email: string | null; role: string; profile_code: string | null; cpf: string | null; password_hash: string };

function candidatesFor(u: Row): string[] {
  const out = ['Colegio@2025'];
  const cpf3 = (u.cpf ?? '').replace(/\D/g, '').slice(0, 3);
  if (u.profile_code) out.push(initialPassword(u.profile_code, u.cpf), `${u.profile_code}@CC2`);
  if (u.email && cpf3.length === 3) {
    out.push(`${u.email.trim().toLowerCase().split('@')[0].replace(/\s+/g, '')}${cpf3}`);
  }
  return [...new Set(out)];
}

async function main() {
  const apply = process.argv.includes('--apply');
  const r = await query(
    `SELECT id, name, email, role, profile_code, cpf, password_hash FROM users
      WHERE role IN ('admin', 'pedagogico', 'professor') AND deleted_at IS NULL
        AND must_change_password = false
      ORDER BY role, name`
  );
  const rows = r.rows as Row[];
  let flagged = 0;
  for (const u of rows) {
    let match = false;
    for (const c of candidatesFor(u)) {
      if (await bcrypt.compare(c, u.password_hash)) { match = true; break; }
    }
    if (!match) continue;
    flagged++;
    console.log(`${u.role.padEnd(10)} ${u.name} <${u.email ?? 'sem e-mail'}>`);
    if (apply) await query(`UPDATE users SET must_change_password = true WHERE id = $1`, [u.id]);
  }
  console.log(`\n${apply ? 'Marcados' : 'Seriam marcados'}: ${flagged} de ${rows.length}${apply ? '' : '  (rode com --apply para aplicar)'}`);
}

main()
  .catch((err) => { console.error(err); process.exitCode = 1; })
  .finally(() => pool.end());
