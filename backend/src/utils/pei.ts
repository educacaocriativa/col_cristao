import { z } from 'zod';

// PEI (Plano Educacional Individualizado) — mesmo conteúdo do SuperPro:
// assistente de 6 etapas (identificação, avaliação inicial, objetivos,
// adaptações, recursos e equipe, acompanhamento). É dado de saúde de menor.

export const CONDITIONS = [
  'typical', 'tea1', 'tea2', 'tea3', 'adhd', 'giftedness', 'visual', 'dyslexia', 'other',
] as const;
export type Condition = (typeof CONDITIONS)[number];

// Perfil de adaptação (base para a prova adaptada no futuro).
export type Perfil = 'tea1' | 'tea2' | 'tea3' | 'tdah' | 'baixa_visao' | 'dislexia' | 'personalizado';
const PERFIL_POR_CONDICAO: Record<Condition, Perfil> = {
  tea1: 'tea1', tea2: 'tea2', tea3: 'tea3', adhd: 'tdah', visual: 'baixa_visao',
  dyslexia: 'dislexia', giftedness: 'personalizado', other: 'personalizado', typical: 'personalizado',
};

export const CONDITION_OTHER_MAX = 3000;

/**
 * Principal + adicionais, como no SuperPro: "typical" nunca tem adicionais, a
 * principal não se repete, valores desconhecidos saem.
 */
export function normalizeConditions(
  condition: Condition,
  extras: readonly string[] | null | undefined,
): { condition: Condition; extra_conditions: Condition[] } {
  if (condition === 'typical') return { condition, extra_conditions: [] };
  const out: Condition[] = [];
  for (const c of extras ?? []) {
    if (c === 'typical' || c === condition) continue;
    if (!(CONDITIONS as readonly string[]).includes(c)) continue;
    if (!out.includes(c as Condition)) out.push(c as Condition);
  }
  return { condition, extra_conditions: out };
}

export function perfisDoAluno(condition: Condition, extras: readonly Condition[]) {
  const perfil = PERFIL_POR_CONDICAO[condition];
  const perfis_extras: Perfil[] = [];
  for (const c of extras) {
    const p = PERFIL_POR_CONDICAO[c];
    if (p === 'personalizado' || p === perfil || perfis_extras.includes(p)) continue;
    perfis_extras.push(p);
  }
  return { perfil, perfis_extras };
}

// ── Validação ────────────────────────────────────────────────

/** AAAA-MM-DD de uma data que existe; vazio vira null. */
const dateField = z.preprocess(
  (v) => (typeof v === 'string' && v.trim() === '' ? null : v),
  z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, 'Data inválida.').refine((s) => {
    const d = new Date(`${s}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
  }, 'Data inválida.').nullable().optional(),
);

const texto = (max: number) => z.string().trim().max(max, `Texto longo demais (máx. ${max} caracteres).`);
const lista = <T extends z.ZodType>(item: T, max: number) => z.array(item).max(max, `Itens demais: use no máximo ${max}.`);

const objetivoSchema = z.object({
  texto: texto(4000),
  bncc: lista(texto(40), 30),
  prazo: z.enum(['curto', 'medio', 'longo']),
  nivel_apoio: z.enum(['continuo', 'pontual', 'independente']),
  situacao: z.enum(['alcancado', 'em_progresso', 'nao_iniciado']),
});

const areaSchema = z.object({
  chave: z.enum(['cognitiva', 'comunicacao', 'socioemocional', 'motora']),
  nivel: z.enum(['nao_realiza', 'apoio_continuo', 'apoio_pontual', 'autonomia']).nullable(),
  descricao: texto(8000),
});

const equipeSchema = z.object({
  nome: texto(200),
  funcao: texto(200),
  assinado: z.boolean().optional(),
  assinado_em: texto(40).optional(),
});

export const ENCAMINHAMENTOS = ['manter', 'avancar', 'rever', 'reduzir_apoio', 'reavaliar'] as const;

const cicloSchema = z.object({
  rotulo: texto(120),
  descricao: texto(8000),
  status: z.enum(['concluido', 'em_aberto']),
  obj_alcancados: z.number().int().min(0).max(1000).optional(),
  obj_total: z.number().int().min(0).max(1000).optional(),
  data: texto(40).optional(),
  barreiras_permanecem: texto(8000).optional(),
  encaminhamento: z.enum(ENCAMINHAMENTOS).optional(),
});

/** Conteúdo do PEI (o que fica no JSON). As datas de vigência/revisão ficam em colunas. */
export const peiContentSchema = z.object({
  revisao_periodo: z.enum(['bimestre', 'trimestre', 'semestre']).nullable().optional(),
  historico: texto(16000).optional(),
  avaliacao_areas: z.array(areaSchema).max(8).optional(),
  barreiras: lista(texto(2000), 80).optional(),
  potencias: lista(texto(2000), 80).optional(),
  objetivos: lista(objetivoSchema, 60).optional(),
  adaptacoes_acesso: z.array(z.enum([
    'enunciado_literal', 'apoio_visual', 'menos_estimulos', 'tempo_ampliado',
    'prova_duas_partes', 'leitura_voz_alta', 'fonte_ampliada',
  ])).max(20).optional(),
  adaptacoes_significativas: z.array(z.enum([
    'reduzir_questoes', 'resposta_selecao', 'priorizar_essenciais', 'objetivos_ano_anterior',
  ])).max(20).optional(),
  criterios_avaliacao: texto(8000).optional(),
  recursos_assistivos: texto(8000).optional(),
  estrategias_sala: texto(8000).optional(),
  orientacoes_familia: texto(8000).optional(),
  equipe: lista(equipeSchema, 30).optional(),
  ciclos: lista(cicloSchema, 40).optional(),
});
export type PeiContent = z.infer<typeof peiContentSchema>;

export const peiSaveSchema = z.object({
  condition: z.enum(CONDITIONS, { error: 'Diagnóstico inválido.' }),
  extra_conditions: z.array(z.enum(CONDITIONS)).max(8).optional(),
  condition_other: z.string().trim().max(CONDITION_OTHER_MAX).nullable().optional(),
  vigencia_inicio: dateField,
  proxima_revisao: dateField,
  pei: peiContentSchema,
  // Versão que a tela abriu (updated_at); null = o aluno ainda não tinha PEI.
  base: z.string({ error: 'Versão do PEI ausente. Recarregue a página.' }).max(40).nullable(),
});

export const followupSchema = z.object({
  rotulo: texto(120).min(1, 'Informe o ciclo.'),
  evolucao: texto(4000).min(1, 'Descreva a evolução observada.'),
  barreiras_permanecem: texto(4000).optional(),
  encaminhamento: z.enum(ENCAMINHAMENTOS),
});

const CAMPOS: Record<string, string> = {
  historico: 'Histórico', avaliacao_areas: 'Avaliação por área', barreiras: 'Barreiras à aprendizagem',
  potencias: 'Potencialidades e interesses', objetivos: 'Objetivos', criterios_avaliacao: 'Critérios de avaliação',
  recursos_assistivos: 'Recursos e tecnologia assistiva', estrategias_sala: 'Estratégias em sala',
  orientacoes_familia: 'Orientações à família', equipe: 'Equipe responsável', ciclos: 'Registro por ciclo',
  condition_other: 'Outros (diagnóstico)', vigencia_inicio: 'Início da vigência', proxima_revisao: 'Próxima revisão',
};

/** Primeira mensagem de erro do zod, em português. */
export function zodMessage(err: z.ZodError): string {
  const issue = err.issues[0];
  if (!issue) return 'Dados inválidos.';
  const campo = issue.path.map((p) => CAMPOS[String(p)]).find(Boolean);
  const msg = issue.message && !/^(Invalid|Too)/.test(issue.message) ? issue.message : 'Valor inválido.';
  return campo ? `${campo}: ${msg}` : msg;
}

/** Remove itens vazios antes de gravar (objetivo sem texto, participante sem nome…). */
export function cleanContent(c: PeiContent): PeiContent {
  const out: PeiContent = { ...c };
  if (out.barreiras) out.barreiras = out.barreiras.filter(Boolean);
  if (out.potencias) out.potencias = out.potencias.filter(Boolean);
  if (out.objetivos) out.objetivos = out.objetivos.filter((o) => o.texto || o.bncc.length);
  if (out.equipe) out.equipe = out.equipe.filter((m) => m.nome || m.funcao);
  if (out.ciclos) out.ciclos = out.ciclos.filter((ci) => ci.rotulo || ci.descricao);
  for (const k of ['historico', 'criterios_avaliacao', 'recursos_assistivos', 'estrategias_sala', 'orientacoes_familia'] as const) {
    if (out[k] === '') delete out[k];
  }
  return out;
}

// ── Situação ─────────────────────────────────────────────────
// Mesma regra do SuperPro:
// - elaboracao: falta ao menos um objetivo com texto OU a data de início;
// - revisao: a próxima revisão já passou;
// - vigente: o resto. (Sem PEI = aluno sem registro.)
export type PeiStatus = 'vigente' | 'elaboracao' | 'revisao';

/** Data de hoje (AAAA-MM-DD) no horário de Brasília (o servidor de produção roda em UTC). */
export const localToday = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });

export function peiStatus(
  content: { objetivos?: { texto?: string }[] } | null | undefined,
  vigenciaInicio: string | null,
  proximaRevisao: string | null,
  hoje: string = localToday(),
): PeiStatus {
  const temObjetivo = (content?.objetivos ?? []).some((o) => (o?.texto ?? '').trim() !== '');
  if (!temObjetivo || !vigenciaInicio) return 'elaboracao';
  if (proximaRevisao && proximaRevisao < hoje) return 'revisao';
  return 'vigente';
}
