import { z } from 'zod';

// Questões da prova (construtor de provas). Mesmo formato e mesmos limites do
// SuperPro (SchoolExamGeneratedActivity / activity-bank-sync.ts), para a fase 2
// (IA e banco) e a fase 3 (prova adaptada) reaproveitarem as mesmas regras.

export const QUESTION_KINDS = [
  'multiple_choice', 'true_false', 'short_answer', 'discursive', 'complete', 'multiple_questions',
] as const;

export const MAX_QUESTIONS = 100;

/** Taxonomia de Bloom revisada (mesmos rótulos do SuperPro). */
export const BLOOM_LEVELS = ['Lembrar', 'Entender', 'Aplicar', 'Analisar', 'Avaliar', 'Criar'] as const;

const str = (max: number, label: string) =>
  z.string({ error: `${label}: texto inválido.` }).trim().max(max, `${label}: no máximo ${max} caracteres.`);
const opt = (max: number, label: string) => str(max, label).optional().default('');

export const questionSchema = z.object({
  id: z.string({ error: 'Identificador de questão inválido.' }).trim().min(1, 'Identificador de questão inválido.').max(80, 'Identificador de questão inválido.').regex(/^[\w-]+$/, 'Identificador de questão inválido.'),
  kind: z.enum(QUESTION_KINDS, { error: 'Escolha o tipo da questão.' }),
  prompt: str(4000, 'Enunciado'),
  support_text: opt(6000, 'Texto de apoio'),
  value: z.number({ error: 'O valor da questão deve ser um número.' }).min(0, 'O valor não pode ser negativo.').max(1000, 'Valor muito alto.').nullable().optional().default(null),
  alternatives: z.array(z.object({
    text: str(1000, 'Alternativa'),
    correct: z.boolean({ error: 'Alternativa: marque se é a correta.' }),
  })).max(8, 'No máximo 8 alternativas.').optional().default([]),
  true_false_items: z.array(z.object({
    text: str(1000, 'Afirmação'),
    value: z.enum(['V', 'F'], { error: 'Afirmação: marque V ou F.' }),
  })).max(10, 'No máximo 10 afirmações.').optional().default([]),
  sub_questions: z.array(z.object({
    text: str(1200, 'Pergunta'),
    answer: opt(2000, 'Gabarito da pergunta'),
  })).max(12, 'No máximo 12 perguntas.').optional().default([]),
  complete_text: opt(4000, 'Texto para completar'),
  hidden_words: z.array(str(80, 'Palavra oculta')).max(20, 'No máximo 20 palavras ocultas.').optional().default([]),
  expected_answer: opt(3000, 'Resposta esperada'),
  response_lines: z.number({ error: 'Linhas: use um número.' }).int('Linhas: use um número inteiro.').min(0).max(40, 'No máximo 40 linhas.').optional().default(3),
  response_lines_blank: z.boolean({ error: 'Estilo do espaço inválido.' }).optional().default(false),
  justification: opt(3000, 'Gabarito comentado'),
  bloom: z.enum(['', ...BLOOM_LEVELS], { error: 'Nível de Bloom inválido.' }).optional().default(''),
  /** Passo a passo (prova adaptada): sai num quadro logo abaixo do enunciado. */
  steps: z.array(str(300, 'Passo a passo')).max(6, 'No máximo 6 passos.').optional().default([]),
  skill_references: z.array(z.string().trim().toUpperCase().regex(/^[A-Z0-9]{4,15}$/, 'Código BNCC inválido.')).max(5, 'No máximo 5 habilidades BNCC.').optional().default([]),
});
export type ExamQuestion = z.infer<typeof questionSchema>;

/**
 * Regras que dependem do tipo. Rascunho pode ficar incompleto (o professor vai
 * montando), então só barra o que deixaria a prova errada: alternativa correta
 * duplicada, itens vazios etc. Devolve a mensagem do primeiro problema.
 */
export function questionProblem(q: ExamQuestion, n: number): string | null {
  const at = `Questão ${n}`;
  const blank = (list: { text: string }[]) => list.some((x) => !x.text);
  if (q.kind === 'multiple_choice') {
    if (blank(q.alternatives)) return `${at}: há alternativa sem texto.`;
    if (q.alternatives.filter((a) => a.correct).length > 1) return `${at}: marque só uma alternativa correta.`;
  }
  if (q.kind === 'true_false' && blank(q.true_false_items)) return `${at}: há afirmação sem texto.`;
  if (q.kind === 'multiple_questions' && blank(q.sub_questions)) return `${at}: há pergunta sem texto.`;
  if (q.hidden_words.some((w) => !w)) return `${at}: há palavra oculta vazia.`;
  return null;
}

/** Só guarda os campos do tipo escolhido (trocar o tipo não deixa lixo). */
export function cleanQuestion(q: ExamQuestion): ExamQuestion {
  const out: ExamQuestion = {
    ...q,
    alternatives: q.kind === 'multiple_choice' ? q.alternatives : [],
    true_false_items: q.kind === 'true_false' ? q.true_false_items : [],
    sub_questions: q.kind === 'multiple_questions' ? q.sub_questions : [],
    complete_text: q.kind === 'complete' ? q.complete_text : '',
    hidden_words: q.kind === 'complete' ? q.hidden_words : [],
    skill_references: [...new Set(q.skill_references)],
    steps: q.steps.filter(Boolean),
  };
  return out;
}
