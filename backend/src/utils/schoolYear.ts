import { query } from '../config/database';

const THIS_YEAR = `EXTRACT(YEAR FROM NOW() AT TIME ZONE 'America/Sao_Paulo')`;

/**
 * Subconsulta SQL: ano letivo mostrado nos resumos de uma unidade. É o mais recente já
 * iniciado entre as turmas ativas (turmas do ano que vem só contam quando o ano começa).
 */
const defaultYearSql = (school: string) =>
  `(SELECT COALESCE(MAX(dy.year) FILTER (WHERE dy.year <= ${THIS_YEAR}), MIN(dy.year))
    FROM classes dc JOIN academic_years dy ON dy.id = dc.academic_year_id
    WHERE dc.school_id = ${school} AND dc.active = true)`;

/** Condição SQL: a turma (alias `c`) é do ano letivo mostrado nos resumos da unidade. */
export const inDefaultYearSql = (c: string) =>
  `(SELECT cy.year FROM academic_years cy WHERE cy.id = ${c}.academic_year_id) = ${defaultYearSql(`${c}.school_id`)}`;

/**
 * Anos que a unidade pode consultar (do mais recente para o mais antigo) e o ano padrão.
 * Ano anterior ao padrão continua na lista depois que as turmas dele são desativadas,
 * se houver notas ou chamadas.
 */
export async function schoolYears(schoolId: string): Promise<{ years: number[]; current: number | null }> {
  const r = await query(
    `SELECT ay.year, bool_or(c.active) AS has_active, ${defaultYearSql('$1')} AS current
     FROM classes c JOIN academic_years ay ON ay.id = c.academic_year_id
     WHERE c.school_id = $1
       AND (c.active = true OR EXISTS (SELECT 1 FROM grades g WHERE g.class_id = c.id)
            OR EXISTS (SELECT 1 FROM attendance a WHERE a.class_id = c.id))
     GROUP BY ay.year ORDER BY ay.year DESC`,
    [schoolId]
  );
  const current = r.rows[0]?.current != null ? Number(r.rows[0].current) : null;
  const years = r.rows.filter((x) => x.has_active || current === null || Number(x.year) < current).map((x) => Number(x.year));
  return { years, current };
}
