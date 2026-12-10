"use client";

import { useMemo, useState } from "react";
import { painelApi } from "../../../_lib/api";
import { useQuery } from "../../../_lib/useQuery";
import { getScoreColor } from "../../_lib/dashboardUtils";
import { fmt1, networkAverage, schoolIssues, type PainelRede, type SchoolStats } from "../redeData";

type SortKey = "name" | "alunos" | "media" | "frequencia" | "abaixo_media";
const card = { background: "rgba(255,255,255,0.03)", border: "1px solid rgba(255,255,255,0.07)" };

export default function RealRelatoriosRede() {
  const { data, loading, error } = useQuery<PainelRede>(() => painelApi.rede() as Promise<PainelRede>);
  const [sort, setSort] = useState<SortKey>("media");

  const schools = useMemo(() => data?.schools ?? [], [data]);
  const sorted = useMemo(() => {
    const val = (s: SchoolStats) => (sort === "name" ? s.name : (s[sort] ?? -1));
    return [...schools].sort((a, b) => {
      const va = val(a), vb = val(b);
      if (typeof va === "string" && typeof vb === "string") return va.localeCompare(vb, "pt-BR");
      return Number(vb) - Number(va);
    });
  }, [schools, sort]);

  const alunos = schools.reduce((s, x) => s + x.alunos, 0);
  const media = networkAverage(schools, "media");
  const freq = networkAverage(schools, "frequencia");
  const atencao = schools.reduce((s, x) => s + x.abaixo_media, 0);
  const freqBaixa = schools.reduce((s, x) => s + x.frequencia_baixa, 0);

  return (
    <div className="p-6 space-y-6">
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div>
          <h1 className="text-2xl font-bold text-white" style={{ fontFamily: "'Space Grotesk',sans-serif" }}>Relatórios da Rede</h1>
          <p className="text-sm mt-0.5" style={{ color: "rgba(255,255,255,0.4)" }}>Comparativo entre as unidades (notas e frequência do ano)</p>
        </div>
        <button onClick={() => window.print()} className="px-4 py-2.5 rounded-xl text-sm font-semibold print:hidden"
          style={{ background: "rgba(255,255,255,0.07)", color: "rgba(255,255,255,0.7)" }}>🖨 Imprimir</button>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
        {[
          { icon: "👨‍🚀", label: "Alunos na rede", value: String(alunos), color: "#60a5fa" },
          { icon: "📊", label: "Média da rede", value: fmt1(media), color: media != null ? getScoreColor(media) : "rgba(255,255,255,0.4)" },
          { icon: "📅", label: "Frequência média", value: freq == null ? "—" : `${fmt1(freq)}%`, color: freq == null ? "rgba(255,255,255,0.4)" : freq < 75 ? "#f87171" : "#34d399" },
          { icon: "⚠️", label: "Média < 70", value: String(atencao), color: atencao ? "#f87171" : "#34d399" },
          { icon: "🚸", label: "Frequência < 75%", value: String(freqBaixa), color: freqBaixa ? "#fbbf24" : "#34d399" },
        ].map((s) => (
          <div key={s.label} className="flex flex-col items-center py-4 rounded-2xl" style={card}>
            <span className="text-xl mb-1">{s.icon}</span>
            <p className="text-xl font-bold" style={{ color: s.color, fontFamily: "'Space Grotesk',sans-serif" }}>{loading ? "…" : s.value}</p>
            <p className="text-xs mt-0.5 text-center" style={{ color: "rgba(255,255,255,0.35)" }}>{s.label}</p>
          </div>
        ))}
      </div>

      {error && <p className="text-sm" style={{ color: "#f87171" }}>{error}</p>}

      {data && (
        <section>
          <div className="flex items-center justify-between gap-3 mb-3 flex-wrap">
            <h2 className="text-sm font-bold text-white">📊 Comparativo por unidade</h2>
            <div className="flex gap-1.5 flex-wrap print:hidden">
              {([["media", "Média"], ["frequencia", "Frequência"], ["abaixo_media", "Em atenção"], ["alunos", "Alunos"], ["name", "Nome"]] as const).map(([k, l]) => (
                <button key={k} onClick={() => setSort(k)} className="px-3 py-1.5 rounded-lg text-xs font-semibold"
                  style={{ background: sort === k ? "rgba(240,192,64,0.15)" : "rgba(255,255,255,0.05)", color: sort === k ? "#f0c040" : "rgba(255,255,255,0.45)" }}>
                  {l}
                </button>
              ))}
            </div>
          </div>

          {sorted.length === 0 ? (
            <p className="text-sm" style={{ color: "rgba(255,255,255,0.4)" }}>Nenhuma unidade cadastrada.</p>
          ) : (
            <div className="overflow-x-auto rounded-2xl" style={card}>
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-[11px] uppercase tracking-wider" style={{ color: "rgba(255,255,255,0.4)" }}>
                    <th className="px-4 py-3">Unidade</th>
                    <th className="px-3 py-3 text-right">Alunos</th>
                    <th className="px-3 py-3 text-right">Prof.</th>
                    <th className="px-3 py-3 text-right">Turmas</th>
                    <th className="px-3 py-3 text-right">Média</th>
                    <th className="px-3 py-3 text-right">Frequência</th>
                    <th className="px-3 py-3 text-right">Média &lt; 70</th>
                    <th className="px-3 py-3 text-right">Freq. &lt; 75%</th>
                    <th className="px-4 py-3">Pendências</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/5">
                  {sorted.map((s) => {
                    const issues = schoolIssues(s);
                    return (
                      <tr key={s.id}>
                        <td className="px-4 py-3">
                          <p className="font-semibold text-white">{s.name}</p>
                          <p className="text-[11px]" style={{ color: "rgba(255,255,255,0.4)" }}>{s.city}/{s.state}</p>
                        </td>
                        <td className="px-3 py-3 text-right text-white">{s.alunos}</td>
                        <td className="px-3 py-3 text-right text-white">{s.professores}</td>
                        <td className="px-3 py-3 text-right text-white">{s.turmas}</td>
                        <td className="px-3 py-3 text-right font-bold" style={{ color: s.media != null ? getScoreColor(s.media) : "rgba(255,255,255,0.3)" }}>{fmt1(s.media)}</td>
                        <td className="px-3 py-3 text-right" style={{ color: s.frequencia == null ? "rgba(255,255,255,0.3)" : s.frequencia < 75 ? "#f87171" : "#34d399" }}>
                          {s.frequencia == null ? "—" : `${fmt1(s.frequencia)}%`}
                        </td>
                        <td className="px-3 py-3 text-right" style={{ color: s.abaixo_media ? "#f87171" : "rgba(255,255,255,0.5)" }}>{s.abaixo_media}</td>
                        <td className="px-3 py-3 text-right" style={{ color: s.frequencia_baixa ? "#fbbf24" : "rgba(255,255,255,0.5)" }}>{s.frequencia_baixa}</td>
                        <td className="px-4 py-3 text-xs" style={{ color: issues.length ? "#fbbf24" : "#34d399" }}>
                          {issues.length ? issues.join(" · ") : "✓ nenhuma"}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          <p className="text-[11px] mt-2" style={{ color: "rgba(255,255,255,0.3)" }}>
            Média: média das notas finais do ano por aluno. Frequência: presenças e faltas justificadas sobre o total de registros.
            Média e frequência da rede são ponderadas pelo número de alunos de cada unidade.
          </p>
        </section>
      )}
    </div>
  );
}
