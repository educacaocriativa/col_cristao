"use client";

import { createContext, useContext, useMemo, useState } from "react";
import { alunosApi } from "../../../_lib/api";
import { useQuery } from "../../../_lib/useQuery";
import { useHydrated } from "../../../_lib/useStoredUser";

export interface Filho {
  id: string;
  name: string;
  classes: string | null;
  internal_enrollment: string | null;
  profile_code?: string | null;
}

interface FilhoState {
  filhos: Filho[];
  filho: Filho | null;
  selectFilho: (id: string) => void;
  loading: boolean;
  error: string | null;
}

const FilhoContext = createContext<FilhoState | null>(null);
const STORAGE_KEY = "cc_controle_filho";

function readStored(): string | null {
  try { return localStorage.getItem(STORAGE_KEY); } catch { return null; }
}

export function FilhoProvider({ children }: { children: React.ReactNode }) {
  const { data, loading, error } = useQuery<Filho[]>(() => alunosApi.getFilhos() as Promise<Filho[]>, []);
  const filhos = useMemo(() => data ?? [], [data]);
  // Escolha feita nesta visita; sem ela, vale a última escolha salva no navegador.
  const [chosenId, setSelectedId] = useState<string | null>(null);
  const hydrated = useHydrated();
  const storedId = useMemo(() => (hydrated ? readStored() : null), [hydrated]);
  const selectedId = chosenId ?? storedId;

  const filho = filhos.find((f) => f.id === selectedId) ?? filhos[0] ?? null;

  function selectFilho(id: string) {
    setSelectedId(id);
    try { localStorage.setItem(STORAGE_KEY, id); } catch { /* sem armazenamento: só não lembra a escolha */ }
  }

  return (
    <FilhoContext.Provider value={{ filhos, filho, selectFilho, loading, error }}>
      {children}
    </FilhoContext.Provider>
  );
}

export function useFilho(): FilhoState {
  const ctx = useContext(FilhoContext);
  if (!ctx) throw new Error("useFilho precisa estar dentro de FilhoProvider");
  return ctx;
}

/** Seletor de filho — só aparece quando há mais de um aluno vinculado. */
export function FilhoSelector() {
  const { filhos, filho, selectFilho } = useFilho();
  if (filhos.length < 2 || !filho) return null;
  return (
    <div className="px-6 pt-4 flex items-center gap-2 flex-wrap">
      <span className="text-xs font-semibold" style={{ color: "rgba(255,255,255,0.4)" }}>Acompanhando:</span>
      {filhos.map((f) => {
        const active = f.id === filho.id;
        return (
          <button key={f.id} onClick={() => selectFilho(f.id)}
            className="px-3 py-1.5 rounded-full text-xs font-semibold transition-all duration-150"
            style={{
              background: active ? "rgba(240,192,64,0.15)" : "rgba(255,255,255,0.05)",
              border: `1px solid ${active ? "rgba(240,192,64,0.5)" : "rgba(255,255,255,0.1)"}`,
              color: active ? "#f0c040" : "rgba(255,255,255,0.6)",
            }}>
            {f.name}
          </button>
        );
      })}
    </div>
  );
}

/**
 * Estados comuns das telas dos pais: carregando, erro ou nenhum filho vinculado.
 * Devolve um elemento para mostrar no lugar da tela, ou null quando há filho.
 */
export function FilhoGate({ title }: { title: string }) {
  const { filho, loading, error } = useFilho();
  if (filho) return null;
  return (
    <div className="p-6 space-y-6">
      <h1 className="text-2xl font-bold text-white" style={{ fontFamily: "'Space Grotesk',sans-serif" }}>{title}</h1>
      <div className="rounded-2xl px-6 py-10 text-center"
        style={{ background: "rgba(255,255,255,0.03)", border: "1px solid rgba(255,255,255,0.08)" }}>
        {loading ? (
          <p className="text-sm" style={{ color: "rgba(255,255,255,0.4)" }}>Carregando…</p>
        ) : error ? (
          <>
            <div className="text-4xl mb-3">⚠️</div>
            <p className="text-sm font-semibold text-white">Não foi possível carregar os dados.</p>
            <p className="text-xs mt-1" style={{ color: "rgba(255,255,255,0.4)" }}>{error}</p>
          </>
        ) : (
          <>
            <div className="text-4xl mb-3">👪</div>
            <p className="text-base font-semibold text-white">Nenhum aluno vinculado à sua conta.</p>
            <p className="text-sm mt-1 max-w-md mx-auto" style={{ color: "rgba(255,255,255,0.45)" }}>
              Procure a secretaria da escola e confirme que o seu e-mail está cadastrado como e-mail da mãe ou do pai na ficha do aluno.
            </p>
          </>
        )}
      </div>
    </div>
  );
}
