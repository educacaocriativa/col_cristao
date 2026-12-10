/**
 * Marca "trocar senha no próximo acesso" para a equipe (admin, coordenação,
 * professor) — ou, com --alunos, para os alunos — que ainda usa uma senha
 * inicial/previsível:
 *   - CÓDIGO@3 primeiros dígitos do CPF  (ou CÓDIGO@CC2 sem CPF)
 *   - Colegio@2025 (padrão antigo)
 *   - início do e-mail + 3 primeiros dígitos do CPF (scripts/resetTeacherPasswordsFromEmailCpf)
 *   - alunos: início do e-mail da mãe + matrícula (scripts/resetStudentPasswordsFromMother)
 *
 * Ninguém perde o acesso: a pessoa entra com a senha de sempre e o sistema
 * pede uma senha nova antes de continuar.
 *
 * Uso:
 *   npm run staff:flag-initial-passwords:preview   (só lista)
 *   npm run staff:flag-initial-passwords           (aplica)
 *   npm run students:flag-initial-passwords:preview / students:flag-initial-passwords
 */
import bcrypt from 'bcrypt';
import { pool, query } from '../config/database';
import { initialPassword } from '../utils/profileCode';

type Row = {
  id: string; name: string; email: string | null; role: string; profile_code: string | null; cpf: string | null;
  password_hash: string; mother_email: string | null; internal_enrollment: string | null;
};

function candidatesFor(u: Row): string[] {
  const out = ['Colegio@2025'];
  const cpf3 = (u.cpf ?? '').replace(/\D/g, '').slice(0, 3);
  if (u.profile_code) out.push(initialPassword(u.profile_code, u.cpf), `${u.profile_code}@CC2`);
  if (u.email && cpf3.length === 3) {
    out.push(`${u.email.trim().toLowerCase().split('@')[0].replace(/\s+/g, '')}${cpf3}`);
  }
  if (u.mother_email && u.internal_enrollment) {
    const start = u.mother_email.trim().toLowerCase().split('@')[0].replace(/\s+/g, '');
    out.push(`${start}${u.internal_enrollment.trim().replace(/\s+/g, '')}`);
  }
  return [...new Set(out)];
}

async function main() {
  const apply = process.argv.includes('--apply');
  const roles = process.argv.includes('--alunos') ? ['aluno'] : ['admin', 'pedagogico', 'professor'];
  const r = await query(
    `SELECT u.id, u.name, u.email, u.role, u.profile_code, u.cpf, u.password_hash,
            sp.mother_email, sp.internal_enrollment
       FROM users u
       LEFT JOIN student_profiles sp ON sp.user_id = u.id
      WHERE u.role = ANY($1::text[]) AND u.deleted_at IS NULL
        AND u.must_change_password = false
      ORDER BY u.role, u.name`,
    [roles]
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
