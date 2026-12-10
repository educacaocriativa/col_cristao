/**
 * Padroniza disciplinas criadas automaticamente pela importação de turmas
 * antes da correção (todas com ícone 📚 e cor #6366f1, nome como veio na planilha):
 *   "português (produção textual)" → "Português (Produção Textual)", ícone/cor
 *   pelo nome e código único na unidade (PORTU, PORT2…).
 *
 * Só muda nome, código, ícone e cor; turmas, notas e livros continuam ligados
 * pela chave interna.
 *
 * Uso:
 *   npm run subjects:standardize:preview   (só lista)
 *   npm run subjects:standardize           (aplica)
 */
import { pool, query } from '../config/database';
import { subjectStyle, titleCaseSubject } from '../utils/subjectStyle';

async function main() {
  const apply = process.argv.includes('--apply');
  const subs = (await query(
    `SELECT s.id, s.school_id, s.name, s.code, sc.name AS school
       FROM subjects s JOIN schools sc ON sc.id = s.school_id
      WHERE s.icon = '📚' AND s.color = '#6366f1'
      ORDER BY sc.name, length(s.name), s.name`
  )).rows;

  // Códigos já usados pelas disciplinas que não serão alteradas
  const used = new Map<string, Set<string>>();
  for (const s of subs) {
    if (used.has(s.school_id)) continue;
    const other = await query(
      `SELECT UPPER(TRIM(code)) AS c FROM subjects
        WHERE school_id = $1 AND code IS NOT NULL AND NOT (icon = '📚' AND color = '#6366f1')`,
      [s.school_id]
    );
    used.set(s.school_id, new Set(other.rows.map((x) => x.c as string)));
  }

  for (const s of subs) {
    const codes = used.get(s.school_id)!;
    const name = titleCaseSubject(s.name);
    const { icon, color } = subjectStyle(name);
    const base = name.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-zA-Z0-9]/g, '').toUpperCase().slice(0, 5) || 'DISC';
    let code = base;
    for (let n = 2; codes.has(code); n++) code = base.slice(0, 5 - String(n).length) + n;
    codes.add(code);
    console.log(`${s.school} | ${s.name} (${s.code ?? '-'}) → ${name} (${code}) ${icon}`);
    if (apply) {
      await query(`UPDATE subjects SET name = $1, code = $2, icon = $3, color = $4 WHERE id = $5`, [name, code, icon, color, s.id]);
    }
  }
  console.log(`\n${apply ? 'Atualizadas' : 'Seriam atualizadas'}: ${subs.length}${apply ? '' : '  (rode com --apply para aplicar)'}`);
}

main()
  .catch((err) => { console.error(err); process.exitCode = 1; })
  .finally(() => pool.end());
