"use client";

import { useMemo } from "react";
import Link from "next/link";
import { alunosApi, comunicadosApi } from "../../_lib/api";
import { useQuery } from "../../_lib/useQuery";
import LoadError from "../_components/LoadError";
import UpcomingEvents from "../_components/UpcomingEvents";
import { getScoreColor } from "../_lib/dashboardUtils";
import { FilhoGate, useFilho } from "./_lib/FilhoContext";

interface GradeRow { bimester: number; score: number | null; final_score: number | null; subject_id: string; subject_name: string; subject_color: string }
interface FreqRow { presencas: number | string; justificadas: number | string; faltas: number | string; total: number | string }
interface Comunicado { id: string; title: string; content: string; priority: string; published_at: string; class_name: string | null }

const card = { background: "rgba(255,255,255,0.03)", border: "1px solid rgba(255,255,255,0.08)" };

function formatNumber(n: number) {
  return Number.isInteger(n) ? String(n) : n.toFixed(1).replace(".", ",");
}

export default function RealHome({ parentName }: { parentName: string }) {
  const { filho } = useFilho();

  const { data: grades, refetch: retryGrades, error: gradesError } = useQuery<GradeRow[]>(
    filho ? () => alunosApi.getNotas(filho.id) as Promise<GradeRow[]> : null,
    [filho?.id]
  );
  const { data: freq, refetch: retryFreq, error: freqError } = useQuery<FreqRow[]>(
    filho ? () => alunosApi.getFrequencia(filho.id) as Promise<FreqRow[]> : null,
    [filho?.id]
  );
  const { data: comunicados, refetch: retryComunicados, error: comunicadosError } = useQuery<Comunicado[]>(
    () => comunicadosApi.list() as Promise<Comunicado[]>,
    []
  );

  // Média por disciplina (média dos bimestres lançados) e média geral
  const subjects = useMemo(() => {
    const map = new Map<string, { name: string; color: string; vals: number[] }>();
    (grades ?? []).forEach((g) => {
      const v = g.final_score ?? g.score;
      if (v === null || v === undefined) return;
      const s = map.get(g.subject_id) ?? { name: g.subject_name, color: g.subject_color, vals: [] };
      s.vals.push(Number(v));
      map.set(g.subject_id, s);
    });
    return [...map.values()].map((s) => ({ ...s, avg: s.vals.reduce((a, b) => a + b, 0) / s.vals.length }));
  }, [grades]);

  const overall = subjects.length ? subjects.reduce((a, s) => a + s.avg, 0) / subjects.length : null;

  const attendance = useMemo(() => {
    const rows = freq ?? [];
    const total = rows.reduce((a, r) => a + Number(r.total), 0);
    const ok = rows.reduce((a, r) => a + Number(r.presencas) + Number(r.justificadas), 0);
    const faltas = rows.reduce((a, r) => a + Number(r.faltas), 0);
    return { total, faltas, rate: total ? (ok / total) * 100 : null };
  }, [freq]);

  if (!filho) return <FilhoGate title="Central da Missão" />;

  const latest = (comunicados ?? []).slice(0, 3);

  return (
    <div className="p-6 space-y-6">
      {/* Boas-vindas */}
      <div className="relative rounded-2xl px-6 py-5 overflow-hidden"
        style={{ background: "linear-gradient(135deg,#1b3a8f 0%,#0a1638 100%)", border: "1px solid rgba(240,192,64,0.2)" }}>
        <div className="absolute right-6 top-1/2 -translate-y-1/2 opacity-10 text-9xl pointer-events-none select-none">🌍</div>
        <p className="text-sm" style={{ color: "rgba(240,192,64,0.7)" }}>Bem-vindo(a), {parentName}</p>
        <h2 className="text-2xl font-bold text-white mt-0.5" style={{ fontFamily: "'Space Grotesk',sans-serif" }}>
          Controle de Missão
        </h2>
        <p className="text-sm mt-1" style={{ color: "rgba(255,255,255,0.6)" }}>
          Cosmonauta: <strong className="text-white">{filho.name}</strong>
          {filho.internal_enrollment ? ` · Mat. ${filho.internal_enrollment}` : ""}
        </p>
        <p className="text-xs mt-1" style={{ color: "rgba(255,255,255,0.4)" }}>{filho.classes || "Sem turma no momento"}</p>
      </div>

      {(gradesError ?? freqError ?? comunicadosError) && (
        <LoadError compact error={gradesError ?? freqError ?? comunicadosError} onRetry={() => { if (gradesError) retryGrades(); if (freqError) retryFreq(); if (comunicadosError) retryComunicados(); }} />
      )}

      {/* Resumo */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <Link href="/dashboard/controle/notas" className="rounded-2xl px-5 py-4 transition-all duration-150" style={card}>
          <p className="text-xs" style={{ color: "rgba(255,255,255,0.4)" }}>📊 Média geral</p>
          <p className="text-2xl font-bold mt-1" style={{ color: overall === null ? "rgba(255,255,255,0.3)" : getScoreColor(overall), fontFamily: "'Space Grotesk',sans-serif" }}>
            {overall === null ? "—" : formatNumber(overall)}
          </p>
          <p className="text-xs mt-0.5" style={{ color: "rgba(255,255,255,0.35)" }}>
            {subjects.length ? `${subjects.length} disciplina(s) com nota` : gradesError ? "Não foi possível carregar" : "Nenhuma nota lançada ainda"}
          </p>
        </Link>
        <Link href="/dashboard/controle/frequencia" className="rounded-2xl px-5 py-4 transition-all duration-150" style={card}>
          <p className="text-xs" style={{ color: "rgba(255,255,255,0.4)" }}>📅 Frequência</p>
          <p className="text-2xl font-bold mt-1" style={{ color: attendance.rate === null ? "rgba(255,255,255,0.3)" : attendance.rate >= 75 ? "#34d399" : "#f87171", fontFamily: "'Space Grotesk',sans-serif" }}>
            {attendance.rate === null ? "—" : `${attendance.rate.toFixed(0)}%`}
          </p>
          <p className="text-xs mt-0.5" style={{ color: "rgba(255,255,255,0.35)" }}>
            {attendance.total ? `${attendance.faltas} falta(s) em ${attendance.total} aula(s)` : freqError ? "Não foi possível carregar" : "Nenhuma chamada registrada"}
          </p>
        </Link>
        <Link href="/dashboard/controle/comunicados" className="rounded-2xl px-5 py-4 transition-all duration-150" style={card}>
          <p className="text-xs" style={{ color: "rgba(255,255,255,0.4)" }}>📢 Comunicados</p>
          <p className="text-2xl font-bold mt-1 text-white" style={{ fontFamily: "'Space Grotesk',sans-serif" }}>
            {comunicados ? comunicados.length : "—"}
          </p>
          <p className="text-xs mt-0.5" style={{ color: "rgba(255,255,255,0.35)" }}>ativos no momento</p>
        </Link>
      </div>

      <UpcomingEvents wide />

      {/* Notas por disciplina */}
      {subjects.length > 0 && (
        <div className="rounded-2xl px-5 py-4 space-y-3" style={card}>
          <p className="text-sm font-semibold text-white">Médias por disciplina</p>
          {subjects.map((s) => (
            <div key={s.name} className="flex items-center gap-3">
              <span className="w-2 h-2 rounded-full shrink-0" style={{ background: s.color }} />
              <span className="flex-1 text-sm" style={{ color: "rgba(255,255,255,0.75)" }}>{s.name}</span>
              <span className="text-sm font-bold" style={{ color: getScoreColor(s.avg) }}>{formatNumber(s.avg)}</span>
            </div>
          ))}
        </div>
      )}

      {/* Últimos comunicados */}
      <div className="rounded-2xl px-5 py-4 space-y-3" style={card}>
        <div className="flex items-center justify-between">
          <p className="text-sm font-semibold text-white">Últimos comunicados</p>
          <Link href="/dashboard/controle/comunicados" className="text-xs" style={{ color: "#f0c040" }}>Ver todos →</Link>
        </div>
        {latest.length === 0 ? (
          <p className="text-sm" style={{ color: "rgba(255,255,255,0.4)" }}>{comunicadosError ? "Não foi possível carregar os comunicados." : "Nenhum comunicado no momento."}</p>
        ) : latest.map((c) => (
          <div key={c.id} className="px-4 py-3 rounded-xl" style={{ background: "rgba(255,255,255,0.03)" }}>
            <div className="flex items-center gap-2">
              {c.priority === "urgente" && <span className="text-xs">🔴</span>}
              <p className="text-sm font-semibold text-white flex-1 truncate">{c.title}</p>
              <span className="text-xs shrink-0" style={{ color: "rgba(255,255,255,0.35)" }}>
                {new Date(c.published_at).toLocaleDateString("pt-BR")}
              </span>
            </div>
            <p className="text-xs mt-1 line-clamp-2" style={{ color: "rgba(255,255,255,0.5)" }}>{c.content}</p>
            {c.class_name && <p className="text-xs mt-1" style={{ color: "rgba(96,165,250,0.8)" }}>{c.class_name}</p>}
          </div>
        ))}
      </div>
    </div>
  );
}
