import { query } from '../config/database';

/**
 * Padronização de disciplinas criadas automaticamente (ex.: importação de turmas):
 * nome com iniciais maiúsculas, ícone/cor pelo nome e código único na unidade.
 * A tabela de ícones é a mesma do frontend (app/dashboard/_lib/subjectStyle.ts).
 */

function normalizeName(name: string): string {
  return name.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
}

const LOWER_WORDS = new Set(['e', 'de', 'da', 'do', 'das', 'dos', 'em', 'a', 'o', 'para', 'com']);

/** "português (produção textual)" → "Português (Produção Textual)"; mantém siglas (ex.: "TI"). */
export function titleCaseSubject(name: string): string {
  const words = name.replace(/\s+/g, ' ').trim().split(' ');
  return words.map((w, i) => {
    if (w.length > 1 && w === w.toUpperCase() && /[A-Z]/.test(w)) return w; // sigla
    const lower = w.toLocaleLowerCase('pt-BR');
    if (i > 0 && LOWER_WORDS.has(lower)) return lower;
    // primeira letra (pulando parênteses/aspas) em maiúscula
    return lower.replace(/^([("'“]*)(\p{L})/u, (_m, pre: string, ch: string) => pre + ch.toLocaleUpperCase('pt-BR'));
  }).join(' ');
}

const STYLES: { match: RegExp; icon: string; color: string }[] = [
  { match: /matematic/, icon: '🔢', color: '#60a5fa' },
  { match: /portugues|lingua portuguesa|producao textual|redacao|literatura/, icon: '📖', color: '#f87171' },
  { match: /educacao fisica|psicomotricidade/, icon: '⚽', color: '#fb923c' },
  { match: /cienci|biologi|^fisica|quimic/, icon: '🔬', color: '#34d399' },
  { match: /histori/, icon: '🏛️', color: '#fbbf24' },
  { match: /geografi/, icon: '🌎', color: '#2dd4bf' },
  { match: /ingle|english|espanhol/, icon: '🗣️', color: '#a78bfa' },
  { match: /arte|musica/, icon: '🎨', color: '#f472b6' },
  { match: /crista|religi|biblia/, icon: '✝️', color: '#f0c040' },
  { match: /computa|tecnolog|robotic/, icon: '💻', color: '#38bdf8' },
  { match: /socioemocional|empreendedor|etica|aprendizagem/, icon: '🌱', color: '#4ade80' },
];
const FALLBACK_COLORS = ['#60a5fa', '#f472b6', '#34d399', '#fbbf24', '#a78bfa', '#fb923c', '#2dd4bf'];

/** Ícone e cor sugeridos pelo nome (palavra-chave; senão, cor estável por hash). */
export function subjectStyle(name: string): { icon: string; color: string } {
  const key = normalizeName(name);
  const hit = STYLES.find((s) => s.match.test(key));
  if (hit) return { icon: hit.icon, color: hit.color };
  let h = 0;
  for (const ch of key) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return { icon: '📚', color: FALLBACK_COLORS[h % FALLBACK_COLORS.length] };
}

/** Código curto que ainda não existe na unidade: PORTU, PORT2, PORT3… */
export async function uniqueSubjectCode(schoolId: string, name: string, excludeId?: string): Promise<string> {
  const base = normalizeName(name).replace(/[^a-z0-9]/g, '').toUpperCase().slice(0, 5) || 'DISC';
  const r = await query(
    `SELECT UPPER(TRIM(code)) AS code FROM subjects
     WHERE school_id = $1 AND code IS NOT NULL AND ($2::uuid IS NULL OR id <> $2)`,
    [schoolId, excludeId ?? null]
  );
  const used = new Set(r.rows.map((x) => x.code as string));
  if (!used.has(base)) return base;
  for (let n = 2; n < 100; n++) {
    const c = base.slice(0, 5 - String(n).length) + n;
    if (!used.has(c)) return c;
  }
  return base + Date.now().toString().slice(-3);
}
