import {
  AREAS, hasOther,
  type AdaptacaoAcesso, type AdaptacaoSignificativa, type AvaliacaoArea, type Ciclo, type Condition,
  type EquipeMembro, type Objetivo, type PeiData, type RevisaoPeriodo,
} from "../../../_lib/pei";

// ── Estado editável do assistente ────────────────────────────
export type Form = {
  condition: Condition;
  extra_conditions: Condition[];
  condition_other: string;
  vigencia_inicio: string;
  revisao_periodo: "" | RevisaoPeriodo;
  proxima_revisao: string;
  historico: string;
  avaliacao_areas: AvaliacaoArea[]; // sempre as 4 áreas, na ordem
  potencias: string; // uma por linha
  barreiras: string;
  objetivos: Objetivo[];
  adaptacoes_acesso: AdaptacaoAcesso[];
  adaptacoes_significativas: AdaptacaoSignificativa[];
  criterios_avaliacao: string;
  recursos_assistivos: string;
  estrategias_sala: string;
  orientacoes_familia: string;
  equipe: EquipeMembro[];
  ciclos: Ciclo[];
};

export const splitLines = (s: string) => s.split("\n").map((l) => l.trim()).filter(Boolean);

export function buildForm(pei: PeiData | null): Form {
  const c = pei?.content ?? {};
  const areas = new Map((c.avaliacao_areas ?? []).map((a) => [a.chave, a]));
  return {
    condition: pei?.condition ?? "typical",
    extra_conditions: [...(pei?.extra_conditions ?? [])],
    condition_other: pei?.condition_other ?? "",
    vigencia_inicio: pei?.vigencia_inicio ?? "",
    revisao_periodo: c.revisao_periodo ?? "",
    proxima_revisao: pei?.proxima_revisao ?? "",
    historico: c.historico ?? "",
    avaliacao_areas: AREAS.map((a) => {
      const prev = areas.get(a.chave);
      return { chave: a.chave, nivel: prev?.nivel ?? null, descricao: prev?.descricao ?? "" };
    }),
    potencias: (c.potencias ?? []).join("\n"),
    barreiras: (c.barreiras ?? []).join("\n"),
    objetivos: (c.objetivos ?? []).map((o) => ({ ...o, bncc: [...o.bncc] })),
    adaptacoes_acesso: [...(c.adaptacoes_acesso ?? [])],
    adaptacoes_significativas: [...(c.adaptacoes_significativas ?? [])],
    criterios_avaliacao: c.criterios_avaliacao ?? "",
    recursos_assistivos: c.recursos_assistivos ?? "",
    estrategias_sala: c.estrategias_sala ?? "",
    orientacoes_familia: c.orientacoes_familia ?? "",
    equipe: (c.equipe ?? []).map((m) => ({ ...m })),
    ciclos: (c.ciclos ?? []).map((ci) => ({ ...ci })),
  };
}

export function buildBody(form: Form) {
  const outros = hasOther(form.condition, form.extra_conditions);
  return {
    condition: form.condition,
    extra_conditions: form.extra_conditions,
    condition_other: outros ? form.condition_other.trim() : null,
    vigencia_inicio: form.vigencia_inicio || null,
    proxima_revisao: form.proxima_revisao || null,
    pei: {
      revisao_periodo: form.revisao_periodo || null,
      historico: form.historico.trim(),
      avaliacao_areas: form.avaliacao_areas,
      barreiras: splitLines(form.barreiras),
      potencias: splitLines(form.potencias),
      objetivos: form.objetivos.filter((o) => o.texto.trim() || o.bncc.length),
      adaptacoes_acesso: form.adaptacoes_acesso,
      adaptacoes_significativas: form.adaptacoes_significativas,
      criterios_avaliacao: form.criterios_avaliacao.trim(),
      recursos_assistivos: form.recursos_assistivos.trim(),
      estrategias_sala: form.estrategias_sala.trim(),
      orientacoes_familia: form.orientacoes_familia.trim(),
      equipe: form.equipe.filter((m) => m.nome.trim() || m.funcao.trim()),
      ciclos: form.ciclos.filter((c) => c.rotulo.trim() || c.descricao.trim()),
    },
  };
}

// ── Duas pessoas editando o mesmo PEI ────────────────────────
// `base` é a versão de onde a tela partiu; `mine`, o que está na tela; `theirs`, a que
// está salva. O que só um lado mudou entra direto; o que os dois mudaram vira escolha.

const FIELDS: { label: string; keys: (keyof Form)[] }[] = [
  { label: "Diagnóstico", keys: ["condition", "extra_conditions", "condition_other"] },
  { label: "Início da vigência", keys: ["vigencia_inicio"] },
  { label: "Revisar a cada", keys: ["revisao_periodo"] },
  { label: "Próxima revisão", keys: ["proxima_revisao"] },
  { label: "Histórico escolar", keys: ["historico"] },
  { label: "Nível de partida por área", keys: ["avaliacao_areas"] },
  { label: "Potencialidades", keys: ["potencias"] },
  { label: "Barreiras", keys: ["barreiras"] },
  { label: "Objetivos", keys: ["objetivos"] },
  { label: "Adaptações de acesso", keys: ["adaptacoes_acesso"] },
  { label: "Adaptações significativas", keys: ["adaptacoes_significativas"] },
  { label: "Critérios de avaliação", keys: ["criterios_avaliacao"] },
  { label: "Recursos e tecnologia assistiva", keys: ["recursos_assistivos"] },
  { label: "Estratégias em sala", keys: ["estrategias_sala"] },
  { label: "Orientações à família", keys: ["orientacoes_familia"] },
  { label: "Equipe responsável", keys: ["equipe"] },
  { label: "Registro por ciclo", keys: ["ciclos"] },
];

/** Texto para comparar: ignora a ordem das chaves e espaços nas pontas. */
const canon = (v: unknown) => JSON.stringify(v, (_k, x) =>
  typeof x === "string" ? x.trim()
    : x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1)))
      : x);

/** Como o formulário fica depois de salvo (sem linhas nem itens vazios). */
function normal(f: Form): Form {
  const { pei, ...rest } = buildBody(f);
  return buildForm({ ...rest, content: pei } as unknown as PeiData);
}

/** Itens acrescentados no fim de uma lista, se o começo continua igual. */
function appended(base: unknown, list: unknown): unknown[] | null {
  if (!Array.isArray(base) || !Array.isArray(list) || list.length < base.length) return null;
  return base.every((x, i) => canon(x) === canon(list[i])) ? list.slice(base.length) : null;
}

export function mergeForms(base: Form, mine: Form, theirs: Form) {
  const b = normal(base), m = normal(mine), t = normal(theirs);
  /** Nos campos em disputa: com a minha versão e com a da outra pessoa. */
  const keepMine = { ...mine }, keepTheirs = { ...mine };
  /** Campos que os dois mudaram; `other` é o texto da outra pessoa, quando o campo é de texto. */
  const both: { label: string; other: string | null }[] = [];
  for (const { label, keys } of FIELDS) {
    const pick = (f: Form) => canon(keys.map((k) => f[k]));
    if (pick(t) === pick(b) || pick(t) === pick(m)) continue; // a outra pessoa não mexeu, ou fez o mesmo
    const take = (to: Form) => Object.assign(to, Object.fromEntries(keys.map((k) => [k, theirs[k]])));
    if (pick(m) === pick(b)) { take(keepMine); take(keepTheirs); continue; }
    const k = keys[0];
    if (k === "ciclos" || k === "objetivos" || k === "equipe") {
      // Um dos lados só acrescentou itens: ficam todos.
      const theirNew = appended(b[k], t[k]), myNew = appended(b[k], m[k]);
      const joined = theirNew ? [...m[k], ...theirNew] : myNew ? [...t[k], ...myNew] : null;
      if (joined) { Object.assign(keepMine, { [k]: joined }); Object.assign(keepTheirs, { [k]: joined }); continue; }
    }
    const other = theirs[k];
    both.push({ label, other: keys.length === 1 && typeof other === "string" ? other.trim() || "(em branco)" : null });
    take(keepTheirs);
  }
  /** `changed`: depois de juntar ainda há algo meu para salvar. */
  return { keepMine, keepTheirs, both, changed: canon(normal(keepMine)) !== canon(t) };
}
