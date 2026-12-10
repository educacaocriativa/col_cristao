import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import { z } from 'zod/v4';

/**
 * Geração de questões com IA (Claude) para as expedições.
 * Só Múltipla Escolha e Verdadeiro/Falso, que são os tipos que o sistema já corrige.
 */

export const BLOOM_LEVELS = ['Conhecimento', 'Compreensão', 'Aplicação', 'Análise', 'Síntese', 'Avaliação'] as const;
const MODEL = 'claude-opus-5-5';

const GeneratedQuestions = z.object({
  questions: z.array(z.object({
    type: z.enum(['multipla_escolha', 'verdadeiro_falso']),
    difficulty: z.enum(['facil', 'medio', 'dificil']),
    bloom_level: z.enum(BLOOM_LEVELS),
    bncc_code: z.string().describe('Código oficial da BNCC (ex.: EF04MA08) ou "" se não tiver certeza'),
    context: z.string().describe('Texto-base, situação-problema ou "" se não houver'),
    command: z.string().describe('Enunciado da questão'),
    alternatives: z.array(z.object({
      text: z.string(),
      is_correct: z.boolean(),
      partial_score: z.number().describe('1 na correta; 0, 0.25, 0.5 ou 0.75 nas demais'),
    })),
  })),
});

export interface QuestionRequest {
  topic: string;
  quantity: number;
  subjectName: string;
  gradeName: string;
  segment: string | null;
  bnccHints: { code: string; description: string }[];
}

export interface GeneratedQuestion {
  type: 'multipla_escolha' | 'verdadeiro_falso';
  difficulty: 'facil' | 'medio' | 'dificil';
  bloom_level: string;
  bncc_code: string | null;
  context: string | null;
  command: string;
  alternatives: { text: string; is_correct: boolean; partial_score: number }[];
}

/** Erro com mensagem que pode ser mostrada ao professor. */
export class GenerationError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

const SYSTEM_PROMPT = `Você ajuda professores de uma escola cristã brasileira a montar avaliações (as "expedições") para os alunos.
Escreva em português do Brasil, com linguagem adequada à idade e ao ano escolar informados.
As questões devem ser corretas do ponto de vista do conteúdo, claras e sem ambiguidade: exatamente uma alternativa correta.

Regras de formato:
- Múltipla escolha: 4 alternativas plausíveis; os distratores devem refletir erros comuns dos alunos, não absurdos.
- Verdadeiro/Falso: exatamente 2 alternativas, nesta ordem: "Verdadeiro" e "Falso"; o enunciado é uma afirmação.
- partial_score: 1 na alternativa correta. Nas erradas use 0; só use 0.25, 0.5 ou 0.75 quando a alternativa estiver parcialmente certa de verdade (raro).
- Varie a posição da alternativa correta entre as questões.
- Misture níveis de dificuldade e da taxonomia de Bloom, a menos que o professor peça outra coisa.
- bncc_code: use um código oficial da BNCC apenas quando tiver certeza de que corresponde ao conteúdo e ao ano; prefira os códigos da lista de referência quando se aplicarem. Na dúvida, deixe "".
- context: use quando um texto-base ou situação-problema ajudar; senão "".
- Não numere as questões nem as alternativas (o sistema coloca as letras).`;

function userPrompt(req: QuestionRequest): string {
  const hints = req.bnccHints.length
    ? req.bnccHints.map((h) => `- ${h.code}: ${h.description}`).join('\n')
    : '(nenhuma cadastrada para este ano e disciplina)';
  return `Crie ${req.quantity} questões sobre o tema abaixo.

Disciplina: ${req.subjectName}
Ano/série: ${req.gradeName}${req.segment ? ` (${req.segment})` : ''}

Habilidades BNCC cadastradas na escola para este ano e disciplina (referência):
${hints}

<tema_do_professor>
${req.topic}
</tema_do_professor>`;
}

const PARTIALS = [0, 0.25, 0.5, 0.75];

/** Confere e ajusta o que veio da IA; descarta questões que não fecham com as regras. */
function sanitize(raw: z.infer<typeof GeneratedQuestions>['questions']): GeneratedQuestion[] {
  const out: GeneratedQuestion[] = [];
  for (const q of raw) {
    const command = q.command.trim();
    if (!command) continue;
    let alts = q.alternatives
      .map((a) => ({ text: a.text.trim(), is_correct: !!a.is_correct, partial_score: Number(a.partial_score) || 0 }))
      .filter((a) => a.text);
    if (q.type === 'verdadeiro_falso') {
      if (alts.length !== 2) continue;
      // Pela palavra, não pela posição (a IA pode inverter a ordem)
      const v = alts.find((a) => /^v/i.test(a.text)) ?? alts[0];
      const f = alts.find((a) => /^f/i.test(a.text)) ?? alts[1];
      if (v === f) continue;
      alts = [
        { text: 'Verdadeiro', is_correct: v.is_correct, partial_score: 0 },
        { text: 'Falso', is_correct: f.is_correct, partial_score: 0 },
      ];
    } else if (alts.length < 2 || alts.length > 6) {
      continue;
    }
    if (alts.filter((a) => a.is_correct).length !== 1) continue;
    alts = alts.map((a) => ({
      ...a,
      // Correta vale 1; as outras só podem 0, 25%, 50% ou 75%
      partial_score: a.is_correct ? 1 : PARTIALS.reduce((best, p) => (Math.abs(p - a.partial_score) < Math.abs(best - a.partial_score) ? p : best), 0),
    }));
    const code = q.bncc_code.trim().toUpperCase();
    out.push({
      type: q.type,
      difficulty: q.difficulty,
      bloom_level: q.bloom_level,
      bncc_code: /^[A-Z0-9]{6,12}$/.test(code) ? code : null,
      context: q.context.trim() || null,
      command,
      alternatives: alts,
    });
  }
  return out;
}

export async function generateQuestions(req: QuestionRequest): Promise<GeneratedQuestion[]> {
  if (!process.env.ANTHROPIC_API_KEY) {
    throw new GenerationError(503, 'A geração com IA não está configurada no servidor.');
  }
  const client = new Anthropic();

  try {
    const response = await client.beta.messages.parse({
      model: MODEL,
      max_tokens: 16000,
      output_config: { effort: 'medium', format: betaZodOutputFormat(GeneratedQuestions) },
      // Se o modelo recusar por engano (filtro de segurança), o próprio servidor tenta outro modelo
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      system: SYSTEM_PROMPT,
      messages: [{ role: 'user', content: userPrompt(req) }],
    });

    console.log(`[IA] questões: ${req.quantity} pedidas · tokens in=${response.usage.input_tokens} out=${response.usage.output_tokens} · ${response.model}`);

    if (response.stop_reason === 'refusal') {
      throw new GenerationError(422, 'A IA não aceitou gerar questões para esse tema. Tente descrever de outro jeito.');
    }
    if (response.stop_reason === 'max_tokens' || !response.parsed_output) {
      throw new GenerationError(502, 'A IA não terminou a resposta. Tente pedir menos questões.');
    }
    const questions = sanitize(response.parsed_output.questions);
    if (!questions.length) {
      throw new GenerationError(502, 'A IA não devolveu questões válidas. Tente de novo.');
    }
    return questions;
  } catch (err) {
    if (err instanceof GenerationError) throw err;
    if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) {
      console.error('[IA] chave recusada:', err.message);
      throw new GenerationError(503, 'A chave da IA foi recusada. Avise a secretaria.');
    }
    if (err instanceof Anthropic.RateLimitError) {
      throw new GenerationError(429, 'A IA está ocupada agora. Espere um minuto e tente de novo.');
    }
    if (err instanceof Anthropic.APIConnectionError) {
      console.error('[IA] sem conexão:', err.message);
      throw new GenerationError(503, 'Não foi possível falar com a IA. Verifique a internet do servidor.');
    }
    if (err instanceof Anthropic.APIError) {
      console.error(`[IA] erro ${err.status}:`, err.message);
      throw new GenerationError(502, 'A IA teve um problema ao gerar as questões. Tente de novo.');
    }
    throw err;
  }
}
