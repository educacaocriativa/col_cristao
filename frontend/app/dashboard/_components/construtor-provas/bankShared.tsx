"use client";

import { useEffect, useState } from "react";
import { bancoQuestoesApi } from "../../../_lib/api";
import { KIND_LABELS, KIND_ORDER, type BankFilters, type BankGroup, type BankItem, type ExamOptions } from "../../../_lib/construtorProvas";

export type Filters = { q: string; subject_id: string; grade_level_id: string; kind: string; bncc: string; mine: boolean };

/** Lista paginada do banco (30 por vez), recarregando quando os filtros mudam. */
export function useBank(f: Filters, reload: number) {
  const [state, setState] = useState<{ key: string; items: BankItem[]; total: number; all: number; groups: BankGroup[]; error: string | null; loading: boolean }>({
    key: "", items: [], total: 0, all: 0, groups: [], error: null, loading: true,
  });
  const [offset, setOffset] = useState(0);
  const params: BankFilters = {
    q: f.q.trim(), subject_id: f.subject_id, grade_level_id: f.grade_level_id, kind: f.kind,
    bncc: f.bncc.trim(), mine: f.mine ? "1" : "",
  };
  const key = JSON.stringify(params) + reload;
  // Filtro mudou: volta para a primeira página.
  const [lastKey, setLastKey] = useState(key);
  if (lastKey !== key) { setLastKey(key); setOffset(0); }

  useEffect(() => {
    let alive = true;
    const t = window.setTimeout(() => {
      bancoQuestoesApi.list({ ...params, offset: String(offset) })
        .then((p) => {
          if (!alive) return;
          const items = Array.isArray(p?.items) ? p.items : [];
          setState((s) => ({ key, items: offset > 0 && s.key === key ? [...s.items, ...items] : items, total: p?.total ?? items.length, all: p?.all ?? 0, groups: Array.isArray(p?.groups) ? p.groups : [], error: null, loading: false }));
        })
        .catch((e) => { if (alive) setState((s) => ({ ...s, key, error: e instanceof Error ? e.message : "Não foi possível carregar o banco.", loading: false })); });
    }, offset > 0 ? 0 : 250);
    return () => { alive = false; window.clearTimeout(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` resume os filtros
  }, [key, offset]);

  const loading = state.key !== key || state.loading;
  return {
    // Enquanto um filtro novo carrega, a lista anterior continua na tela.
    items: state.items,
    total: state.total,
    /** Total do banco, sem filtros. */
    all: state.all,
    /** Onde estão as questões, quando o filtro não acha nada. */
    groups: state.key === key ? state.groups : [],
    error: state.key === key ? state.error : null,
    loading,
    more: state.items.length < state.total && !loading ? () => { setState((s) => ({ ...s, loading: true })); setOffset(state.items.length); } : null,
  };
}

export function BankFilterBar({ f, set, options, showMine = true }: {
  f: Filters; set: (p: Partial<Filters>) => void; options: ExamOptions; showMine?: boolean;
}) {
  return (
    <div className="prv-filters">
      <input type="text" value={f.q} onChange={(e) => set({ q: e.target.value })} placeholder="Buscar no enunciado ou nas alternativas…" aria-label="Buscar questão" />
      <select value={f.subject_id} onChange={(e) => set({ subject_id: e.target.value })} aria-label="Componente curricular">
        <option value="">Todos os componentes</option>
        {options.subjects.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
      </select>
      <select value={f.grade_level_id} onChange={(e) => set({ grade_level_id: e.target.value })} aria-label="Ano ou série">
        <option value="">Todos os anos</option>
        {options.grades.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
      </select>
      <select value={f.kind} onChange={(e) => set({ kind: e.target.value })} aria-label="Tipo de questão">
        <option value="">Todos os tipos</option>
        {KIND_ORDER.map((k) => <option key={k} value={k}>{KIND_LABELS[k]}</option>)}
      </select>
      <input type="text" value={f.bncc} onChange={(e) => set({ bncc: e.target.value })} placeholder="BNCC (ex.: EF04MA)" aria-label="Habilidade da BNCC" />
      {showMine && (
        <label className="prv-chk"><input type="checkbox" checked={f.mine} onChange={(e) => set({ mine: e.target.checked })} />Somente minhas</label>
      )}
    </div>
  );
}

/**
 * Banco vazio com esses filtros: mostra onde estão as questões e leva direto
 * para lá (limpa busca, tipo, BNCC e "somente minhas").
 */
export function BankGroupsHint({ groups, options, set }: { groups: BankGroup[]; options: ExamOptions; set: (p: Partial<Filters>) => void }) {
  if (!groups.length) return null;
  const go = (g: BankGroup) => set({
    q: "", kind: "", bncc: "", mine: false,
    // Componente ou ano fora da lista do filtro: mostra "Todos" em vez de um filtro invisível.
    subject_id: options.subjects.some((s) => s.id === g.subject_id) ? g.subject_id : "",
    grade_level_id: options.grades.some((x) => x.id === g.grade_level_id) ? g.grade_level_id : "",
  });
  return (
    <div className="prv-groups">
      <p>As questões do banco estão em:</p>
      <div>
        {groups.map((g) => (
          <button key={`${g.subject_id}-${g.grade_level_id}`} type="button" className="prv-chip prv-chip-btn" onClick={() => go(g)}>
            {g.n} em {g.subject_name} · {g.grade_name} →
          </button>
        ))}
      </div>
    </div>
  );
}

export const usesLabel = (n: number) => `${n} uso${n === 1 ? "" : "s"}`;
