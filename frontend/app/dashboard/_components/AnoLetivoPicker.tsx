"use client";

import { useState } from "react";
import { alunosApi } from "../../_lib/api";
import { useQuery } from "../../_lib/useQuery";
import LoadError from "./LoadError";

/**
 * Ano letivo escolhido no boletim/frequência de um aluno. `year` é null enquanto
 * ninguém escolhe: o servidor usa o mais recente com notas ou chamadas.
 */
export function useAnoLetivo(studentId: string | undefined) {
  const { data: years, error, refetch } = useQuery<number[]>(
    studentId ? () => alunosApi.getAnos(studentId) : null,
    [studentId]
  );
  // Guarda de quem é a escolha: ao trocar de aluno, volta para o ano mais recente
  const [picked, setPicked] = useState<{ id: string; year: number } | null>(null);
  const year = picked && picked.id === studentId ? picked.year : null;
  const latest = years?.[0] ?? null;
  return {
    year,
    years: years ?? [],
    shown: year ?? latest,
    isPast: year !== null && year !== latest,
    error,
    refetch,
    setYear: (y: number) => { if (studentId) setPicked({ id: studentId, year: y }); },
  };
}

/** Seletor de ano letivo. Só aparece quando há mais de um ano, ou quando o único não é o atual. */
export default function AnoLetivoPicker({ ano }: { ano: ReturnType<typeof useAnoLetivo> }) {
  if (ano.error) return <LoadError compact what="os anos letivos" error={ano.error} onRetry={ano.refetch} />;
  if (!ano.years.length || (ano.years.length === 1 && ano.years[0] === new Date().getFullYear())) return null;
  return (
    <div className="flex items-center gap-2 flex-wrap" role="group" aria-label="Ano letivo">
      <span className="text-xs font-semibold" style={{ color: "rgba(255,255,255,0.5)" }}>Ano letivo</span>
      {ano.years.map((y) => {
        const on = y === ano.shown;
        return (
          <button key={y} type="button" onClick={() => ano.setYear(y)} aria-pressed={on}
            className="px-3 py-1.5 rounded-xl text-xs font-semibold"
            style={{
              background: on ? "rgba(240,192,64,0.15)" : "rgba(255,255,255,0.04)",
              border: `1px solid ${on ? "rgba(240,192,64,0.4)" : "rgba(255,255,255,0.07)"}`,
              color: on ? "#f0c040" : "rgba(255,255,255,0.5)",
            }}>
            {y}
          </button>
        );
      })}
    </div>
  );
}
