"use client";

import { useState } from "react";
import { alunosApi } from "../../_lib/api";
import { useQuery } from "../../_lib/useQuery";
import LoadError from "./LoadError";
import YearButtons from "./YearButtons";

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
  return <YearButtons years={ano.years} shown={ano.shown} onPick={ano.setYear} />;
}
