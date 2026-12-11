// PEI (Plano Educacional Individualizado) — tipos, rótulos e regras usados pela
// lista, pelo editor e pela impressão. Mesmo conteúdo e textos do SuperPro.

export type Condition =
  | "typical" | "tea1" | "tea2" | "tea3" | "adhd" | "giftedness" | "visual" | "dyslexia" | "other";
export type PeiStatus = "vigente" | "elaboracao" | "revisao";
export type RevisaoPeriodo = "bimestre" | "trimestre" | "semestre";
export type AreaChave = "cognitiva" | "comunicacao" | "socioemocional" | "motora";
export type AreaNivel = "nao_realiza" | "apoio_continuo" | "apoio_pontual" | "autonomia";
export type Prazo = "curto" | "medio" | "longo";
export type NivelApoio = "continuo" | "pontual" | "independente";
export type Situacao = "alcancado" | "em_progresso" | "nao_iniciado";
export type AdaptacaoAcesso =
  | "enunciado_literal" | "apoio_visual" | "menos_estimulos" | "tempo_ampliado"
  | "prova_duas_partes" | "leitura_voz_alta" | "fonte_ampliada";
export type AdaptacaoSignificativa =
  | "reduzir_questoes" | "resposta_selecao" | "priorizar_essenciais" | "objetivos_ano_anterior";
export type Encaminhamento = "manter" | "avancar" | "rever" | "reduzir_apoio" | "reavaliar";

export interface AvaliacaoArea { chave: AreaChave; nivel: AreaNivel | null; descricao: string }
export interface Objetivo { texto: string; bncc: string[]; prazo: Prazo; nivel_apoio: NivelApoio; situacao: Situacao }
export interface EquipeMembro { nome: string; funcao: string; assinado?: boolean; assinado_em?: string }
export interface Ciclo {
  rotulo: string;
  descricao: string;
  status: "concluido" | "em_aberto";
  obj_alcancados?: number;
  obj_total?: number;
  data?: string;
  barreiras_permanecem?: string;
  encaminhamento?: Encaminhamento;
}

export interface PeiContent {
  revisao_periodo?: RevisaoPeriodo | null;
  historico?: string;
  avaliacao_areas?: AvaliacaoArea[];
  barreiras?: string[];
  potencias?: string[];
  objetivos?: Objetivo[];
  adaptacoes_acesso?: AdaptacaoAcesso[];
  adaptacoes_significativas?: AdaptacaoSignificativa[];
  criterios_avaliacao?: string;
  recursos_assistivos?: string;
  estrategias_sala?: string;
  orientacoes_familia?: string;
  equipe?: EquipeMembro[];
  ciclos?: Ciclo[];
}

export interface PeiData {
  condition: Condition;
  extra_conditions: Condition[];
  condition_other: string | null;
  content: PeiContent;
  vigencia_inicio: string | null;
  proxima_revisao: string | null;
  status: PeiStatus;
  created_at: string;
  updated_at: string;
  updated_by_name: string | null;
}

export interface PeiStudent {
  id: string;
  name: string;
  school_name: string | null;
  classes: string | null;
  internal_enrollment: string | null;
}

export interface PeiDetail { student: PeiStudent; pei: PeiData | null }

export interface PeiListRow {
  id: string;
  name: string;
  school_name: string | null;
  classes: string | null;
  condition: Condition;
  extra_conditions: Condition[];
  proxima_revisao: string | null;
  revisao_periodo: RevisaoPeriodo | null;
  objetivos_total: number;
  objetivos_alcancados: number;
  status: PeiStatus;
  updated_at: string;
}

export interface PeiSemPeiRow { id: string; name: string; school_name: string | null; classes: string | null }
export interface PeiList { peis: PeiListRow[]; sem_pei: PeiSemPeiRow[] }

// ── Etapas ───────────────────────────────────────────────────
export const ETAPAS = ["ident", "aval", "obj", "adap", "equipe", "acomp"] as const;
export type Etapa = (typeof ETAPAS)[number];
export const ETAPA_LABEL: Record<Etapa, string> = {
  ident: "Identificação",
  aval: "Avaliação inicial",
  obj: "Objetivos",
  adap: "Adaptações",
  equipe: "Recursos e equipe",
  acomp: "Acompanhamento",
};

// ── Diagnóstico ──────────────────────────────────────────────
export const DIAG_OPTS: { value: Condition; label: string }[] = [
  { value: "tea1", label: "TEA nível 1 — suporte substancial" },
  { value: "tea2", label: "TEA nível 2 — suporte substancial" },
  { value: "tea3", label: "TEA nível 3 — suporte muito substancial" },
  { value: "adhd", label: "TDAH" },
  { value: "giftedness", label: "Superdotação / altas habilidades" },
  { value: "visual", label: "Deficiência visual" },
  { value: "dyslexia", label: "Dislexia" },
  { value: "other", label: "Outros (selecionar opções)" },
  { value: "typical", label: "Sem diagnóstico específico" },
];

/** Rótulo curto (lista e impressão). */
export const DIAG_SHORT: Record<Condition, string> = {
  tea1: "TEA nível 1",
  tea2: "TEA nível 2",
  tea3: "TEA nível 3",
  adhd: "TDAH",
  giftedness: "Superdotação",
  visual: "Def. visual",
  dyslexia: "Dislexia",
  other: "Outros",
  typical: "Sem diagnóstico",
};

/** Cor da etiqueta de cada diagnóstico na lista. */
export const DIAG_COLOR: Record<Condition, string> = {
  tea1: "#f97316", tea2: "#f97316", tea3: "#f97316",
  adhd: "#38bdf8", giftedness: "#a78bfa", visual: "#34d399",
  dyslexia: "#f0c040", other: "#94a3b8", typical: "#64748b",
};

export const OTHER_CONDITIONS = [
  "Transtorno do Desenvolvimento Intelectual (deficiência intelectual)",
  "Transtorno do Desenvolvimento da Linguagem (TDL)",
  "Transtorno do Desenvolvimento da Coordenação (TDC)",
  "Discalculia — dificuldades específicas de aprendizagem da matemática",
  "Disgrafia — dificuldades relacionadas à escrita, especialmente ao seu aspecto gráfico",
  "Transtorno específico da aprendizagem com prejuízo na leitura-escrita",
  "Transtorno específico da aprendizagem com prejuízo na matemática",
  "Deficiência intelectual leve",
  "Atraso global do desenvolvimento",
  "Funcionamento intelectual limítrofe",
  "Transtorno obsessivo-compulsivo (TOC)",
  "Transtorno de ansiedade generalizada",
  "Paralisia cerebral",
  "Hidrocefalia",
  "Meningite com sequelas neurológicas",
  "Distrofias musculares",
  "Síndrome de Down",
  "Baixa visão",
  "Deficiência auditiva",
  "Atrofia cerebral",
] as const;
export const CONDITION_OTHER_MAX = 3000;

/** Texto de "Outros" = uma linha por opção marcada + descrição livre. */
export function parseOtherConditions(value: string) {
  const lines = value.split(/\r?\n/);
  const selected = OTHER_CONDITIONS.filter((l) => lines.some((line) => line.trim() === l)) as string[];
  const description = lines.filter((line) => !(OTHER_CONDITIONS as readonly string[]).includes(line.trim())).join("\n");
  return { selected, description };
}
export function formatOtherConditions(selected: readonly string[], description: string) {
  return [...OTHER_CONDITIONS.filter((l) => selected.includes(l)), description].filter(Boolean).join("\n");
}

/** Todas as condições do aluno (principal primeiro). Sem diagnóstico → []. */
export function conditionList(c: Condition, extras: readonly Condition[]): Condition[] {
  if (c === "typical") return [];
  return [c, ...extras.filter((x) => x !== c && x !== "typical")];
}

/** Marca/desmarca uma condição: "sem diagnóstico" limpa tudo; a primeira marcada é a principal. */
export function toggleCondition(
  cur: { condition: Condition; extra_conditions: Condition[] },
  value: Condition,
): { condition: Condition; extra_conditions: Condition[] } {
  if (value === "typical") return { condition: "typical", extra_conditions: [] };
  const list = conditionList(cur.condition, cur.extra_conditions);
  const next = list.includes(value) ? list.filter((c) => c !== value) : [...list, value];
  if (next.length === 0) return { condition: "typical", extra_conditions: [] };
  return { condition: next[0], extra_conditions: next.slice(1) };
}

export function hasOther(c: Condition, extras: readonly Condition[]) {
  return conditionList(c, extras).includes("other");
}

// ── Avaliação inicial ────────────────────────────────────────
export const AREAS: { chave: AreaChave; nome: string; desc: string; icon: string }[] = [
  { chave: "cognitiva", nome: "Cognitiva e acadêmica", desc: "Leitura, escrita, raciocínio, atenção à tarefa", icon: "🧠" },
  { chave: "comunicacao", nome: "Comunicação e linguagem", desc: "Expressão oral, compreensão, uso funcional da fala", icon: "💬" },
  { chave: "socioemocional", nome: "Socioemocional", desc: "Interação, regulação, tolerância à frustração", icon: "🤝" },
  { chave: "motora", nome: "Motora e autonomia", desc: "Coordenação, higiene, alimentação, materiais", icon: "✋" },
];
export const NIVEIS: { value: AreaNivel; label: string }[] = [
  { value: "nao_realiza", label: "Não realiza" },
  { value: "apoio_continuo", label: "Com apoio contínuo" },
  { value: "apoio_pontual", label: "Com apoio pontual" },
  { value: "autonomia", label: "Com autonomia" },
];

// ── Objetivos ────────────────────────────────────────────────
export const PRAZO_OPTS: { value: Prazo; label: string }[] = [
  { value: "curto", label: "Curto (bimestre)" },
  { value: "medio", label: "Médio (semestre)" },
  { value: "longo", label: "Longo (ano)" },
];
export const APOIO_OPTS: { value: NivelApoio; label: string }[] = [
  { value: "continuo", label: "Contínuo" },
  { value: "pontual", label: "Pontual" },
  { value: "independente", label: "Independente" },
];
export const SIT_OPTS: { value: Situacao; label: string }[] = [
  { value: "alcancado", label: "Alcançado" },
  { value: "em_progresso", label: "Em progresso" },
  { value: "nao_iniciado", label: "Não iniciado" },
];

// ── Adaptações ───────────────────────────────────────────────
export const ADAPTACOES_ACESSO: AdaptacaoAcesso[] = [
  "enunciado_literal", "apoio_visual", "menos_estimulos", "tempo_ampliado",
  "prova_duas_partes", "leitura_voz_alta", "fonte_ampliada",
];
export const ADAPTACOES_SIGNIFICATIVAS: AdaptacaoSignificativa[] = [
  "reduzir_questoes", "resposta_selecao", "priorizar_essenciais", "objetivos_ano_anterior",
];
export const ACESSO_META: Record<AdaptacaoAcesso, { tt: string; ds: string }> = {
  enunciado_literal: { tt: "Enunciado em linguagem literal", ds: "Sem metáfora, ironia ou duplo sentido; uma instrução por frase." },
  apoio_visual: { tt: "Apoio visual nas questões", ds: "Ícone ou imagem indicando o que fazer em cada item." },
  menos_estimulos: { tt: "Menos estímulos na página", ds: "Uma questão por bloco, margens amplas, sem elementos decorativos." },
  tempo_ampliado: { tt: "Tempo ampliado", ds: "Até 50% a mais para concluir a avaliação." },
  prova_duas_partes: { tt: "Prova em duas partes", ds: "Aplicação dividida em dois momentos, com pausa entre eles." },
  leitura_voz_alta: { tt: "Leitura do enunciado em voz alta", ds: "Mediador ou professor lê o comando antes de o estudante iniciar." },
  fonte_ampliada: { tt: "Fonte ampliada e mais entrelinha", ds: "Corpo 16 pt com espaçamento 1,8." },
};
export const SIGNIF_META: Record<AdaptacaoSignificativa, { tt: string; ds: string }> = {
  reduzir_questoes: { tt: "Reduzir a quantidade de questões", ds: "Mantém as habilidades avaliadas, com menos itens por habilidade." },
  resposta_selecao: { tt: "Substituir resposta escrita por seleção", ds: "Item dissertativo vira múltipla escolha ou associação." },
  priorizar_essenciais: { tt: "Priorizar habilidades essenciais", ds: "Avaliar apenas as habilidades definidas como prioritárias no PEI." },
  objetivos_ano_anterior: { tt: "Objetivos de ano anterior", ds: "Conteúdo de nível anterior, quando o objetivo do PEI assim indicar." },
};

// ── Revisão, equipe e ciclos ─────────────────────────────────
export const REV_OPTS: { value: RevisaoPeriodo; label: string }[] = [
  { value: "bimestre", label: "Bimestre" },
  { value: "trimestre", label: "Trimestre" },
  { value: "semestre", label: "Semestre" },
];
export const FUNCOES = ["Professora regente", "Coordenação pedagógica", "AEE / Sala de recursos", "Família", "Mediador"];
export const CIC_STATUS: { value: Ciclo["status"]; label: string }[] = [
  { value: "em_aberto", label: "Em aberto" },
  { value: "concluido", label: "Concluído" },
];
export const ENCAMINHAMENTO_OPTS: { value: Encaminhamento; label: string }[] = [
  { value: "manter", label: "Manter os objetivos e as adaptações" },
  { value: "avancar", label: "Avançar para novos objetivos" },
  { value: "rever", label: "Rever objetivos não alcançados" },
  { value: "reduzir_apoio", label: "Reduzir o nível de apoio" },
  { value: "reavaliar", label: "Encaminhar para reavaliação" },
];

export const STATUS_META: Record<PeiStatus | "sempei", { label: string; color: string }> = {
  vigente: { label: "Vigente", color: "#34d399" },
  elaboracao: { label: "Em elaboração", color: "#f0c040" },
  revisao: { label: "Em revisão", color: "#f87171" },
  sempei: { label: "Sem PEI", color: "#94a3b8" },
};

/**
 * Ciclo atual pelo período de revisão ("2º bimestre"), no calendário escolar:
 * 4 bimestres (jan–abr, mai–jul, ago–set, out–dez), 3 trimestres (jan–mai,
 * jun–ago, set–dez) ou 2 semestres (jan–jul, ago–dez).
 */
export function cycleLabel(period: RevisaoPeriodo | null | undefined, date = new Date()) {
  const m = date.getMonth(); // 0 = janeiro
  if (period === "trimestre") return `${m <= 4 ? 1 : m <= 7 ? 2 : 3}º trimestre`;
  if (period === "semestre") return `${m <= 6 ? 1 : 2}º semestre`;
  return `${m <= 3 ? 1 : m <= 6 ? 2 : m <= 8 ? 3 : 4}º bimestre`;
}

/** "2026-06-15" (ou ISO) → "15/06/2026". Vazio → "—". */
export function fmtDate(iso?: string | null) {
  if (!iso) return "—";
  const d = new Date(iso.length <= 10 ? `${iso}T12:00:00` : iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString("pt-BR");
}

export function initials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "?";
  return ((parts[0][0] ?? "") + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase();
}

/** Diagnósticos para exibição ("TEA nível 1, TDAH"). */
export function diagText(c: Condition, extras: readonly Condition[]) {
  const list = conditionList(c, extras);
  return list.length ? list.map((x) => DIAG_SHORT[x]).join(", ") : DIAG_SHORT.typical;
}

// ── Rascunho no navegador ────────────────────────────────────
// Guarda o trabalho não salvo do editor só nesta aba, com o dono gravado; é
// apagado ao sair do sistema e ignorado se outro usuário entrar na mesma aba.
const DRAFT_PREFIX = "cc_pei_rascunho:";

export function readDraft<T>(studentId: string, ownerId: string): { form: T; at: string } | null {
  try {
    const raw = sessionStorage.getItem(DRAFT_PREFIX + studentId);
    if (!raw) return null;
    const d = JSON.parse(raw) as { owner: string; form: T; at: string };
    if (d.owner !== ownerId) { sessionStorage.removeItem(DRAFT_PREFIX + studentId); return null; }
    return { form: d.form, at: d.at };
  } catch { return null; }
}
export function writeDraft<T>(studentId: string, ownerId: string, form: T) {
  try {
    sessionStorage.setItem(DRAFT_PREFIX + studentId, JSON.stringify({ owner: ownerId, form, at: new Date().toISOString() }));
  } catch { /* armazenamento indisponível */ }
}
export function removeDraft(studentId: string) {
  try { sessionStorage.removeItem(DRAFT_PREFIX + studentId); } catch { /* idem */ }
}
export function clearAllDrafts() {
  try {
    for (let i = sessionStorage.length - 1; i >= 0; i--) {
      const k = sessionStorage.key(i);
      if (k?.startsWith(DRAFT_PREFIX)) sessionStorage.removeItem(k);
    }
  } catch { /* idem */ }
}
