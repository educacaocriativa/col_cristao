/**
 * Utilidades para nomes de disciplina digitados livremente
 * (ex.: "Arte", "artes", "ARTE" são a mesma disciplina).
 */

/** Sem acento, minúscula e sem espaços extras. */
function normalizeName(name: string): string {
  return name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/** Chave de comparação: nome normalizado e sem plural simples ("artes" = "arte"). */
export function subjectKey(name: string): string {
  return normalizeName(name).replace(/s$/, "");
}

function hasAccent(s: string) {
  return s.normalize("NFD") !== s;
}

function capitalize(s: string) {
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
}

/**
 * Agrupa variações do mesmo nome e devolve uma forma "bem escrita" de cada:
 * prefere a que começa com maiúscula, tem acentos e não está no plural.
 */
export function dedupeSubjects(names: string[]): string[] {
  const best = new Map<string, { name: string; score: number }>();
  for (const raw of names) {
    const name = raw.replace(/\s+/g, " ").trim();
    if (!name) continue;
    const key = subjectKey(name);
    const score =
      (name.charAt(0) === name.charAt(0).toUpperCase() ? 4 : 0) +
      (hasAccent(name) ? 2 : 0) +
      (/s$/i.test(name) ? 0 : 1);
    const cur = best.get(key);
    if (!cur || score > cur.score) best.set(key, { name, score });
  }
  return [...best.values()]
    .map((v) => capitalize(v.name))
    .sort((a, b) => a.localeCompare(b, "pt-BR"));
}

/** Se o texto digitado corresponde a uma disciplina conhecida, usa a forma padronizada. */
export function canonicalSubject(input: string, known: string[]): string {
  const clean = input.replace(/\s+/g, " ").trim();
  if (!clean) return "";
  const key = subjectKey(clean);
  return known.find((k) => subjectKey(k) === key) ?? capitalize(clean);
}

const STYLES: { match: RegExp; icon: string; color: string }[] = [
  { match: /matematic/, icon: "🔢", color: "#60a5fa" },
  { match: /portugues|lingua portuguesa|producao textual|redacao|literatura/, icon: "📖", color: "#f87171" },
  { match: /educacao fisica|psicomotricidade/, icon: "⚽", color: "#fb923c" },
  { match: /cienci|biologi|^fisica|quimic/, icon: "🔬", color: "#34d399" },
  { match: /histori/, icon: "🏛️", color: "#fbbf24" },
  { match: /geografi/, icon: "🌎", color: "#2dd4bf" },
  { match: /ingle|english|espanhol/, icon: "🗣️", color: "#a78bfa" },
  { match: /arte|musica/, icon: "🎨", color: "#f472b6" },
  { match: /crista|religi|biblia/, icon: "✝️", color: "#f0c040" },
  { match: /computa|tecnolog|robotic/, icon: "💻", color: "#38bdf8" },
  { match: /socioemocional|empreendedor|etica|aprendizagem/, icon: "🌱", color: "#4ade80" },
];

const FALLBACK_COLORS = ["#60a5fa", "#f472b6", "#34d399", "#fbbf24", "#a78bfa", "#fb923c", "#2dd4bf"];

/** Ícone e cor estáveis para uma disciplina (por palavra-chave; senão, por hash do nome). */
export function subjectStyle(name: string | null | undefined): { icon: string; color: string } {
  if (!name) return { icon: "📚", color: "#f0c040" };
  const key = normalizeName(name);
  const hit = STYLES.find((s) => s.match.test(key));
  if (hit) return { icon: hit.icon, color: hit.color };
  let h = 0;
  for (const ch of key) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return { icon: "📚", color: FALLBACK_COLORS[h % FALLBACK_COLORS.length] };
}
