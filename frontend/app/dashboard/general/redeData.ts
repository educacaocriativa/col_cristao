// Dados do GET /api/painel/rede (visão consolidada das unidades)
export interface SchoolStats {
  id: string;
  name: string;
  city: string;
  state: string;
  active: boolean;
  turmas: number;
  alunos: number;
  professores: number;
  coordenadores: number;
  admins: number;
  media: number | null;
  abaixo_media: number;
  frequencia: number | null;
  frequencia_baixa: number;
  alunos_sem_turma: number;
  turmas_sem_cronograma: number;
  disciplinas_sem_professor: number;
  chamadas_hoje: number;
  chamadas_feitas: number;
  ultimo_acesso: string | null;
}

export interface PainelRede {
  today: string;
  schools: SchoolStats[];
  conteudo: { livros: number; provas: number; habilidades_bncc: number; unidades_excluidas: number };
}

export const fmt1 = (v: number | null | undefined) => (v === null || v === undefined ? "—" : Number(v).toFixed(1));

/** Média ponderada pelo número de alunos de cada unidade (ignora unidades sem notas). */
export function networkAverage(schools: SchoolStats[], key: "media" | "frequencia"): number | null {
  let sum = 0, weight = 0;
  for (const s of schools) {
    const v = s[key];
    if (v === null || v === undefined) continue;
    const w = Math.max(1, s.alunos);
    sum += Number(v) * w;
    weight += w;
  }
  return weight ? sum / weight : null;
}

/** Lista de pendências de cadastro de uma unidade, em texto. */
export function schoolIssues(s: SchoolStats): string[] {
  const out: string[] = [];
  if (s.admins === 0) out.push("sem admin");
  if (s.turmas === 0) out.push("sem turmas");
  if (s.alunos_sem_turma > 0) out.push(`${s.alunos_sem_turma} aluno${s.alunos_sem_turma > 1 ? "s" : ""} sem turma`);
  if (s.disciplinas_sem_professor > 0) out.push(`${s.disciplinas_sem_professor} disciplina${s.disciplinas_sem_professor > 1 ? "s" : ""} sem professor ativo`);
  if (s.turmas_sem_cronograma > 0) out.push(`${s.turmas_sem_cronograma} turma${s.turmas_sem_cronograma > 1 ? "s" : ""} sem cronograma`);
  return out;
}

export function lastAccessLabel(iso: string | null): string {
  if (!iso) return "nunca acessada";
  const days = Math.floor((Date.now() - new Date(iso).getTime()) / 86400000);
  if (days <= 0) return "acesso hoje";
  if (days === 1) return "acesso ontem";
  return `último acesso há ${days} dias`;
}
