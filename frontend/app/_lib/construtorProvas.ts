// Construtor de provas — tipos, rótulos e regras da tela (iguais ao SuperPro).

export type QuestionKind =
  | "multiple_choice" | "true_false" | "short_answer" | "discursive" | "complete" | "multiple_questions";

export type ExamQuestion = {
  id: string;
  kind: QuestionKind;
  prompt: string;
  support_text: string;
  value: number | null;
  alternatives: { text: string; correct: boolean }[];
  true_false_items: { text: string; value: "V" | "F" }[];
  sub_questions: { text: string; answer: string }[];
  complete_text: string;
  hidden_words: string[];
  expected_answer: string;
  response_lines: number;
  response_lines_blank: boolean;
  justification: string;
  bloom: BloomLevel | "";
  skill_references: string[];
  /** Passo a passo (prova adaptada): sai num quadro antes da resposta. */
  steps: string[];
};

export const BLOOM_LEVELS = ["Lembrar", "Entender", "Aplicar", "Analisar", "Avaliar", "Criar"] as const;
export type BloomLevel = (typeof BLOOM_LEVELS)[number];

export type ExamHeader = {
  title: string;
  subject_id: string;
  grade_level_id: string;
  class_id: string | null;
  exam_date: string | null;
  instructions: string;
};

export type ExamDetail = ExamHeader & {
  id: string;
  school_id: string;
  questions: ExamQuestion[];
  version: number;
  creator_id: string | null;
  created_at: string;
  updated_at: string;
  subject_name: string;
  grade_name: string;
  max_alternatives: number | null;
  class_name: string | null;
  school_name: string;
  creator_name: string | null;
  updated_by_name: string | null;
  can_delete: boolean;
  // Versão adaptada pelo PEI (fase 3)
  base_exam_id: string | null;
  adapted_for_student_id: string | null;
  adaptation: Adaptation | null;
  reviewed_version: number | null;
  reviewed_at: string | null;
  reviewed_by_name: string | null;
  is_adapted: boolean;
  review_ok: boolean;
  student_name: string | null;
  base_title: string | null;
  // Aprovação da coordenação (fase 4)
  status: ExamStatus;
  approved_version: number | null;
  status_at: string | null;
  status_comment: string | null;
  status_by_name: string | null;
  approved_ok: boolean;
  approval_required: boolean;
  base_status: ExamStatus | null;
  base_approved_ok: boolean | null;
  can_approve: boolean;
  /** Da unidade da prova (pode enviar para aprovação). */
  can_flow: boolean;
  /** Pode cancelar o envio ou reabrir: quem criou, a coordenação ou a direção. */
  can_manage: boolean;
  /** Motivo de não poder imprimir (null = pode). */
  print_block: string | null;
  /** Só a parte da aprovação. */
  approval_block: string | null;
  events?: ExamEvent[];
};

export type ExamStatus = "draft" | "pending" | "approved" | "returned";
export const STATUS_LABEL: Record<ExamStatus, string> = {
  draft: "Rascunho", pending: "Aguardando aprovação", approved: "Aprovada", returned: "Devolvida",
};
export type ExamEvent = { action: "submitted" | "cancelled" | "approved" | "returned" | "reopened"; comment: string | null; version: number | null; created_at: string; actor_name: string | null };
export const EVENT_LABEL: Record<ExamEvent["action"], string> = {
  submitted: "enviou para aprovação", cancelled: "cancelou o envio", approved: "aprovou", returned: "devolveu", reopened: "reabriu para edição",
};

/** Pacote da turma: a prova original, os alunos (ordem alfabética) e as versões adaptadas usadas. */
export type ExamPackage = {
  exam: ExamDetail;
  students: { id: string; name: string; adapted_id: string | null; warning: string | null }[];
  adapted: ExamDetail[];
};

export type AdaptationPlan = {
  perfil: string;
  perfis: string[];
  conditions: string[];
  font_scale: number;
  line_scale: number;
  sand: boolean;
  roteiro: boolean;
  pausas: boolean;
  passo_a_passo: boolean;
  duas_partes: boolean;
  per_page: number;
  flags: string[];
  acesso: string[];
  significativas: string[];
};
export type AdaptationChange = { id: string; original: ExamQuestion | null; removed: boolean; change: string; significant: boolean };
export type Adaptation = {
  plan: AdaptationPlan;
  report: { summary: string; notes: string[]; changes: AdaptationChange[]; roteiro: string[] };
  perfil_label: string;
  generated_at: string;
};
export type AdaptStudent = {
  id: string;
  name: string;
  classes: string | null;
  adapted_id: string | null;
  review_ok: boolean;
  conditions: string[];
  perfil: string;
  adaptations: number;
};

/** Itens da declaração de revisão (texto do SuperPro). */
export const REVIEW_ITEMS = [
  "O conteúdo está correto e o gabarito confere.",
  "A versão adaptada avalia o mesmo que a original (ou a mudança está prevista no PEI).",
  "As adaptações combinam com o PEI do estudante.",
  "Não há linguagem preconceituosa, estereotipada ou que exponha o estudante.",
  "Não há dados pessoais além do necessário (LGPD).",
  "Sei que a versão foi gerada com apoio de IA e assumo a responsabilidade pelo uso.",
];

export type ExamListRow = {
  id: string;
  title: string;
  exam_date: string | null;
  updated_at: string;
  subject_name: string;
  grade_name: string;
  class_name: string | null;
  creator_name: string | null;
  school_name: string;
  question_count: number;
  total_value: number;
  can_delete: boolean;
  /** Enviada ou aprovada pela coordenação (ela ou a prova original): não aceita edição. */
  locked?: boolean;
  base_exam_id: string | null;
  student_name: string | null;
  is_adapted: boolean;
  review_ok: boolean;
  adapted_count: number;
  status: ExamStatus;
  approved_ok: boolean;
};

export type ExamOptions = {
  subjects: { id: string; name: string }[];
  grades: { id: string; name: string; max_alternatives: number | null }[];
  classes: { id: string; name: string; grade_level_id: string }[];
  approval_required?: boolean;
};

export const KIND_LABELS: Record<QuestionKind, string> = {
  multiple_choice: "Múltipla escolha",
  true_false: "Verdadeiro/Falso",
  short_answer: "Resposta curta",
  discursive: "Discursiva",
  complete: "Completar",
  multiple_questions: "Múltiplas perguntas",
};
export const KIND_ORDER = Object.keys(KIND_LABELS) as QuestionKind[];
export const KIND_ICON: Record<QuestionKind, string> = {
  multiple_choice: "🔘", true_false: "✅", short_answer: "✏️", discursive: "📝", complete: "🧩", multiple_questions: "🔢",
};

// ── Banco de questões da unidade ─────────────────────────────
export type BankItem = {
  id: string;
  subject_id: string;
  subject_name: string;
  grade_level_id: string;
  grade_name: string;
  question: ExamQuestion;
  usage_count: number;
  creator_name: string | null;
  school_name: string;
  created_at: string;
  updated_at: string;
  source_exam_id: string | null;
  can_edit: boolean;
  mine: boolean;
};
export type BankGroup = { subject_id: string; subject_name: string; grade_level_id: string; grade_name: string; n: number };
/** `groups`: onde estão as questões, quando o filtro não acha nada. */
export type BankPage = { total: number; all: number; page_size: number; items: BankItem[]; groups?: BankGroup[] };
export type BankFilters = { q?: string; subject_id?: string; grade_level_id?: string; kind?: string; bncc?: string; mine?: string; offset?: string };

// ── Geração com IA ───────────────────────────────────────────
export const DIFFICULTY_OPTS = [
  { value: "mista", label: "Mista" }, { value: "facil", label: "Fácil" }, { value: "media", label: "Média" }, { value: "dificil", label: "Difícil" },
] as const;
export type GenRequest = {
  exam_id: string;
  theme: string;
  quantity: number;
  kinds: QuestionKind[];
  difficulty: (typeof DIFFICULTY_OPTS)[number]["value"];
  content: string;
  objective: string;
  support_text: string;
  instructions: string;
  bncc: string[];
  christian_worldview: boolean;
  neurodiversity: boolean;
};
export type GenResult = { questions: ExamQuestion[]; warnings: string[] };
/** Importar de PDF/foto: questões lidas pela IA + marcas por questão. */
export type ImportFlags = { number: string; figure: string; ai_answer: boolean };
export type ImportResult = { questions: ExamQuestion[]; flags: Record<string, ImportFlags>; warnings: string[] };

export const LIMITS = {
  prompt: 4000, support: 6000, alternative: 1000, alternatives: 8, tf: 10, sub: 12, subText: 1200, subAnswer: 2000,
  complete: 4000, hidden: 20, hiddenWord: 80, answer: 3000, lines: 40, bncc: 5, questions: 100,
  title: 200, instructions: 3000,
};

const rid = () =>
  (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `q${Date.now()}${Math.random().toString(36).slice(2)}`);

export function newQuestion(kind: QuestionKind, alternatives = 4): ExamQuestion {
  return {
    id: rid(),
    kind,
    prompt: "",
    support_text: "",
    value: null,
    alternatives: kind === "multiple_choice"
      ? Array.from({ length: Math.min(Math.max(alternatives, 2), LIMITS.alternatives) }, () => ({ text: "", correct: false }))
      : [],
    true_false_items: kind === "true_false" ? [{ text: "", value: "V" }, { text: "", value: "F" }] : [],
    sub_questions: kind === "multiple_questions" ? [{ text: "", answer: "" }, { text: "", answer: "" }] : [],
    complete_text: "",
    hidden_words: [],
    expected_answer: "",
    response_lines: kind === "discursive" ? 5 : 3,
    response_lines_blank: false,
    justification: "",
    bloom: "",
    skill_references: [],
    steps: [],
  };
}

/** Copia com novo id (duplicar questão). */
export const cloneQuestion = (q: ExamQuestion): ExamQuestion => ({ ...structuredClone(q), id: rid() });

/** Completa campos ausentes de questões antigas/IA. */
export function normalizeQuestion(q: Partial<ExamQuestion> & { id: string; kind: QuestionKind }): ExamQuestion {
  return { ...newQuestion(q.kind), ...q, alternatives: q.alternatives ?? [], steps: q.steps ?? [], true_false_items: q.true_false_items ?? [], sub_questions: q.sub_questions ?? [] } as ExamQuestion;
}

export const letter = (i: number) => String.fromCharCode(97 + i); // a, b, c…

export const totalValue = (qs: ExamQuestion[]) =>
  qs.reduce((s, q) => s + (typeof q.value === "number" ? q.value : 0), 0);

export const fmtValue = (n: number) => n.toLocaleString("pt-BR", { maximumFractionDigits: 2 });

export function fmtDate(iso?: string | null) {
  if (!iso) return "";
  const d = new Date(iso.length <= 10 ? `${iso}T12:00:00` : iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString("pt-BR");
}

/** O que falta para a questão ficar pronta (aviso no cartão; não impede salvar). */
export function questionWarnings(q: ExamQuestion): string[] {
  const w: string[] = [];
  if (!q.prompt.trim()) w.push("sem enunciado");
  if (q.kind === "multiple_choice") {
    if (q.alternatives.length < 2) w.push("menos de 2 alternativas");
    if (!q.alternatives.some((a) => a.correct)) w.push("sem alternativa correta");
  }
  if (q.kind === "true_false" && q.true_false_items.length === 0) w.push("sem afirmações");
  if (q.kind === "multiple_questions" && q.sub_questions.length === 0) w.push("sem perguntas");
  if (q.kind === "complete") {
    if (!q.complete_text.trim()) w.push("sem texto para completar");
    else if (!q.complete_text.includes("___") && q.hidden_words.length === 0) w.push("sem lacunas (use ___ ou palavras ocultas)");
  }
  return w;
}

/** Problemas que o servidor recusaria — o editor mostra antes de salvar. */
export function questionProblem(q: ExamQuestion, n: number): string | null {
  const at = `Questão ${n}`;
  if (q.kind === "multiple_choice") {
    if (q.alternatives.some((a) => !a.text.trim())) return `${at}: há alternativa sem texto.`;
    if (q.alternatives.filter((a) => a.correct).length > 1) return `${at}: marque só uma alternativa correta.`;
  }
  if (q.kind === "true_false" && q.true_false_items.some((t) => !t.text.trim())) return `${at}: há afirmação sem texto.`;
  if (q.kind === "multiple_questions" && q.sub_questions.some((s) => !s.text.trim())) return `${at}: há pergunta sem texto.`;
  return null;
}

/**
 * Partes do texto de "Completar": as lacunas são os "___" e as palavras ocultas
 * (que viram lacuna na folha do aluno). Devolve trechos de texto e lacunas
 * (com a resposta, quando há).
 */
export function completeParts(text: string, hidden: string[]): ({ t: "text"; v: string } | { t: "gap"; answer: string })[] {
  const words = hidden.map((w) => w.trim()).filter(Boolean)
    .sort((a, b) => b.length - a.length)
    .map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const re = new RegExp(`(_{3,}${words.length ? `|(?<![\\p{L}\\p{N}])(?:${words.join("|")})(?![\\p{L}\\p{N}])` : ""})`, "giu");
  const out: ({ t: "text"; v: string } | { t: "gap"; answer: string })[] = [];
  let last = 0;
  for (const m of text.matchAll(re)) {
    if (m.index > last) out.push({ t: "text", v: text.slice(last, m.index) });
    out.push({ t: "gap", answer: m[0].startsWith("___") ? "" : m[0] });
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push({ t: "text", v: text.slice(last) });
  return out;
}

export function openExamPackage(id: string, w?: Window | null) {
  const url = `/prova-pacote/${id}`;
  if (w) w.location.href = url;
  else window.open(url, "_blank", "noopener");
}

export function openExamPrint(id: string, gabarito: boolean, w?: Window | null) {
  const url = `/prova-imprimir/${id}${gabarito ? "?gabarito=1" : ""}`;
  if (w) w.location.href = url;
  else window.open(url, "_blank", "noopener");
}
