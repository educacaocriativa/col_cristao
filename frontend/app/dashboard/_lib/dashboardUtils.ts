export function getInitials(name: string): string {
  return name
    .split(" ")
    .slice(0, 2)
    .map((w) => w[0])
    .join("")
    .toUpperCase();
}

/** CPF na tela: 000.000.000-00 (aceita incompleto, enquanto a pessoa digita). */
export function formatCpf(v: string | null | undefined): string {
  return (v ?? "").replace(/\D/g, "").slice(0, 11)
    .replace(/(\d{3})(\d)/, "$1.$2").replace(/(\d{3})(\d)/, "$1.$2").replace(/(\d{3})(\d{1,2})$/, "$1-$2");
}

const SHIFT_LABEL: Record<string, string> = { manha: "Manhã", tarde: "Tarde", noturno: "Noturno", integral: "Integral" };
export const shiftLabel = (shift: string) => SHIFT_LABEL[shift] ?? shift;

/** O mesmo nome pode existir em dois turnos: nas listas, a turma aparece com o turno. */
export const turmaLabel = (t: { full_name: string; shift: string }) => `${t.full_name} · ${shiftLabel(t.shift)}`;

/** Turno digitado em planilha ("Manhã", "matutino", "noite"…) → valor do sistema, ou null. */
export function parseShift(raw: string): string | null {
  const v = raw.normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase();
  const synonyms: Record<string, string> = { matutino: "manha", vespertino: "tarde", noite: "noturno" };
  const shift = synonyms[v] ?? v;
  return Object.hasOwn(SHIFT_LABEL, shift) ? shift : null;
}

/** Aviso antes de desativar uma disciplina; diz em quais turmas ativas ela está. */
export function deactivateSubjectText(name: string, usedIn: string[] = []): string {
  if (!usedIn.length) return `Desativar ${name}?`;
  const shown = usedIn.slice(0, 5).join(", ") + (usedIn.length > 5 ? ` e mais ${usedIn.length - 5}` : "");
  return `${name} está em uso em ${usedIn.length} turma${usedIn.length > 1 ? "s ativas" : " ativa"}: ${shown}.\n\n`
    + "Desativada, ela some dessas turmas para professores e alunos. Nada é apagado: se você reativar, ela volta.\n\nDesativar mesmo assim?";
}

export function getDeepestPageTitle<T>(
  pathname: string,
  titles: Record<string, T>,
  fallbackKey: string
): T {
  return (
    Object.entries(titles)
      .filter(([key]) => pathname.startsWith(key))
      .sort((a, b) => b[0].length - a[0].length)[0]?.[1] ?? titles[fallbackKey]
  );
}

export function getScoreColor(value: number): string {
  if (value >= 85) return "#34d399";
  if (value >= 70) return "#fbbf24";
  return "#f87171";
}

export function getGreeting(): string {
  const h = new Date().getHours();
  if (h < 12) return "Bom dia";
  if (h < 18) return "Boa tarde";
  return "Boa noite";
}

// As telas de turma (visão geral, chamada, notas, diário) são as mesmas para o
// professor (/dashboard/piloto) e para o admin (/dashboard/comandante). Esta
// função devolve a área em que a tela foi aberta, para os links não trocarem
// o menu lateral.
export function turmaAreaBase(pathname: string | null): "/dashboard/comandante" | "/dashboard/navegador" | "/dashboard/piloto" {
  if (pathname?.startsWith("/dashboard/comandante")) return "/dashboard/comandante";
  if (pathname?.startsWith("/dashboard/navegador")) return "/dashboard/navegador";
  return "/dashboard/piloto";
}
