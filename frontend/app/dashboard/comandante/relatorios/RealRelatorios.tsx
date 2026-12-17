"use client";

import { useState } from "react";
import { relatoriosApi, turmasApi } from "../../../_lib/api";
import { useQuery } from "../../../_lib/useQuery";
import LoadError from "../../_components/LoadError";
import YearButtons from "../../_components/YearButtons";
import { getScoreColor } from "../../_lib/dashboardUtils";

interface Desempenho {
  /** Anos com turmas ativas e o ano mostrado (nulo quando há uma turma escolhida). */
  years?: number[];
  year?: number | null;
  passing: number;
  minAttendance: number;
  resumo: { media: number | null; alunos_avaliados: number; alunos_abaixo: number; alunos_total: number; frequencia: number | null };
  byBimester: { bimester: number; media: number; alunos: number }[];
  classAverages: { class_id: string; class_name: string; alunos: number; media: number | null; abaixo: number; frequencia: number | null }[];
  subjectAverages: { subject_id: string; subject_name: string; color: string | null; media: number; abaixo: number }[];
  atRiskStudents: { student_id: string; student_name: string; class_name: string; media: number; disciplinas_abaixo: number; disciplinas: string }[];
  lowAttendance: { student_id: string; student_name: string; class_name: string; faltas: number; aulas: number; frequencia: number }[];
}

interface Turma { id: string; full_name: string | null; name: string; academic_year?: number | null }

const card = { background: "rgba(255,255,255,0.03)", border: "1px solid rgba(255,255,255,0.07)" };
const NONE = "rgba(255,255,255,0.3)";

function freqColor(p: number, min: number) {
  if (p >= 90) return "#34d399";
  if (p >= min) return "#fbbf24";
  return "#f87171";
}

function Bar({ value, color }: { value: number; color: string }) {
  return (
    <div className="w-full h-2 rounded-full" style={{ background: "rgba(255,255,255,0.08)" }}>
      <div className="h-2 rounded-full transition-all duration-500" style={{ width: `${Math.max(0, Math.min(100, value))}%`, background: color }} />
    </div>
  );
}

function Section({ title, subtitle, children }: { title: string; subtitle?: string; children: React.ReactNode }) {
  return (
    <section className="rounded-2xl p-5 space-y-4" style={card}>
      <div>
        <h2 className="text-sm font-bold text-white">{title}</h2>
        {subtitle && <p className="text-xs mt-0.5" style={{ color: "rgba(255,255,255,0.4)" }}>{subtitle}</p>}
      </div>
      {children}
    </section>
  );
}

export default function RealRelatorios() {
  const [classId, setClassId] = useState("");
  const [bimester, setBimester] = useState<number | null>(null);
  const [year, setYear] = useState<number | null>(null);

  const { data: turmas, error: turmasError, refetch: retryTurmas } = useQuery<Turma[]>(() => turmasApi.list() as Promise<Turma[]>);
  const { data, loading, error } = useQuery<Desempenho>(
    () => relatoriosApi.desempenho({
      ...(classId ? { class_id: classId } : {}),
      ...(bimester ? { bimester: String(bimester) } : {}),
      ...(year ? { year: String(year) } : {}),
    }) as Promise<Desempenho>,
    [classId, bimester, year]
  );
  // Com uma turma escolhida, o ano é o dela
  const classYear = classId ? turmas?.find((t) => t.id === classId)?.academic_year ?? null : null;

  const r = data?.resumo;
  const passing = data?.passing ?? 70;
  const minAtt = data?.minAttendance ?? 75;
  const empty = (msg: string) => <p className="text-xs py-4 text-center" style={{ color: "rgba(255,255,255,0.35)" }}>{msg}</p>;

  return (
    <div className="p-6 space-y-5">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-2xl font-bold text-white" style={{ fontFamily: "'Space Grotesk',sans-serif" }}>Relatórios</h1>
          <p className="text-sm mt-0.5" style={{ color: "rgba(255,255,255,0.4)" }}>Desempenho e frequência da unidade</p>
        </div>
        <button onClick={() => window.print()} className="px-4 py-2 rounded-xl text-xs font-bold print:hidden"
          style={{ background: "rgba(255,255,255,0.07)", color: "rgba(255,255,255,0.7)" }}>
          🖨 Imprimir
        </button>
      </div>

      <YearButtons years={data?.years ?? []} shown={classYear ?? data?.year ?? null} onPick={(y) => { setYear(y); setClassId(""); }} />

      {/* Filtros */}
      <div className="flex flex-wrap items-center gap-3 print:hidden">
        <select value={classId} onChange={(e) => setClassId(e.target.value)}
          className="px-4 py-2.5 rounded-xl text-sm text-white outline-none"
          style={{ background: "rgba(255,255,255,0.07)", border: "1px solid rgba(255,255,255,0.12)" }}>
          <option value="" style={{ background: "#0a1638" }}>Todas as turmas</option>
          {(turmas ?? []).map((t) => (
            <option key={t.id} value={t.id} style={{ background: "#0a1638" }}>{t.full_name || t.name}</option>
          ))}
        </select>
        <div className="flex gap-1.5">
          {[null, 1, 2, 3, 4].map((b) => (
            <button key={b ?? "all"} onClick={() => setBimester(b)}
              className="px-3 py-2 rounded-xl text-xs font-bold"
              style={{
                background: bimester === b ? "rgba(240,192,64,0.15)" : "rgba(255,255,255,0.04)",
                color: bimester === b ? "#f0c040" : "rgba(255,255,255,0.5)",
                border: `1px solid ${bimester === b ? "rgba(240,192,64,0.4)" : "rgba(255,255,255,0.07)"}`,
              }}>
              {b ? `${b}º Bim.` : "Ano todo"}
            </button>
          ))}
        </div>
        {loading && <span className="text-xs" style={{ color: "rgba(255,255,255,0.4)" }}>Atualizando...</span>}
      </div>

      {turmasError && <LoadError compact what="as turmas" error={turmasError} onRetry={retryTurmas} />}
      {error && <div className="rounded-xl px-4 py-3 text-sm" style={{ background: "rgba(248,113,113,0.1)", color: "#f87171" }}>{error}</div>}

      {data && r && (
        <>
          {/* Resumo */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            {[
              { icon: "⭐", label: "Média geral", value: r.media != null ? r.media.toFixed(1) : "—", color: r.media != null ? getScoreColor(r.media) : NONE },
              { icon: "⚠️", label: `Alunos com média < ${passing}`, value: r.alunos_avaliados ? `${r.alunos_abaixo}` : "—",
                sub: r.alunos_avaliados ? `de ${r.alunos_avaliados} avaliados` : "sem notas lançadas", color: r.alunos_abaixo > 0 ? "#f87171" : "#34d399" },
              { icon: "✅", label: "Frequência geral", value: r.frequencia != null ? `${Math.round(r.frequencia)}%` : "—", color: r.frequencia != null ? freqColor(r.frequencia, minAtt) : NONE },
              { icon: "👥", label: "Alunos matriculados", value: String(r.alunos_total), color: "#60a5fa" },
            ].map((s) => (
              <div key={s.label} className="rounded-2xl px-4 py-4" style={card}>
                <div className="flex items-center gap-2 mb-2">
                  <span className="text-xl">{s.icon}</span>
                  <p className="text-xs" style={{ color: "rgba(255,255,255,0.45)" }}>{s.label}</p>
                </div>
                <p className="text-2xl font-bold" style={{ color: s.color, fontFamily: "'Space Grotesk', sans-serif" }}>{s.value}</p>
                {"sub" in s && s.sub && <p className="text-[11px] mt-0.5" style={{ color: "rgba(255,255,255,0.35)" }}>{s.sub}</p>}
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
            {/* Por bimestre */}
            <Section title="Média por bimestre">
              {data.byBimester.length === 0 ? empty("Nenhuma nota lançada.") : (
                <div className="space-y-3">
                  {[1, 2, 3, 4].map((b) => {
                    const row = data.byBimester.find((x) => x.bimester === b);
                    return (
                      <div key={b} className="flex items-center gap-3">
                        <span className="w-16 text-xs shrink-0" style={{ color: "rgba(255,255,255,0.5)" }}>{b}º Bim.</span>
                        <div className="flex-1">{row ? <Bar value={row.media} color={getScoreColor(row.media)} /> : <Bar value={0} color={NONE} />}</div>
                        <span className="w-12 text-right text-sm font-bold" style={{ color: row ? getScoreColor(row.media) : NONE }}>
                          {row ? row.media.toFixed(1) : "—"}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
            </Section>

            {/* Por disciplina */}
            <Section title="Média por disciplina" subtitle={`Da menor para a maior · ⚠ = alunos abaixo de ${passing}`}>
              {data.subjectAverages.length === 0 ? empty("Nenhuma nota lançada.") : (
                <div className="space-y-3">
                  {data.subjectAverages.map((s) => (
                    <div key={s.subject_id} className="flex items-center gap-3">
                      <span className="w-28 text-xs truncate shrink-0 text-white">{s.subject_name}</span>
                      <div className="flex-1"><Bar value={s.media} color={getScoreColor(s.media)} /></div>
                      <span className="w-12 text-right text-sm font-bold" style={{ color: getScoreColor(s.media) }}>{s.media.toFixed(1)}</span>
                      <span className="w-10 text-right text-[11px]" style={{ color: s.abaixo ? "#f87171" : "rgba(255,255,255,0.25)" }}>
                        {s.abaixo ? `⚠ ${s.abaixo}` : "—"}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </Section>
          </div>

          {/* Por turma */}
          <Section title="Turmas">
            {data.classAverages.length === 0 ? empty("Nenhuma turma.") : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-xs text-left" style={{ color: "rgba(255,255,255,0.4)" }}>
                      <th className="py-2 font-semibold">Turma</th>
                      <th className="py-2 font-semibold text-center">Alunos</th>
                      <th className="py-2 font-semibold text-center">Média</th>
                      <th className="py-2 font-semibold text-center">Abaixo de {passing}</th>
                      <th className="py-2 font-semibold text-center">Frequência</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/5">
                    {data.classAverages.map((c) => (
                      <tr key={c.class_id}>
                        <td className="py-2.5 text-white">{c.class_name}</td>
                        <td className="py-2.5 text-center" style={{ color: "rgba(255,255,255,0.6)" }}>{c.alunos}</td>
                        <td className="py-2.5 text-center font-bold" style={{ color: c.media != null ? getScoreColor(c.media) : NONE }}>
                          {c.media != null ? c.media.toFixed(1) : "—"}
                        </td>
                        <td className="py-2.5 text-center" style={{ color: c.abaixo ? "#f87171" : "rgba(255,255,255,0.3)" }}>
                          {c.media != null ? c.abaixo : "—"}
                        </td>
                        <td className="py-2.5 text-center font-semibold" style={{ color: c.frequencia != null ? freqColor(c.frequencia, minAtt) : NONE }}>
                          {c.frequencia != null ? `${Math.round(c.frequencia)}%` : "—"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Section>

          <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
            {/* Alunos em atenção (notas) */}
            <Section title="⚠️ Alunos em atenção — notas" subtitle={`Média abaixo de ${passing} em pelo menos uma disciplina`}>
              {data.atRiskStudents.length === 0 ? empty("Nenhum aluno abaixo da média. 🎉") : (
                <div className="space-y-2">
                  {data.atRiskStudents.map((s) => (
                    <div key={s.student_id} className="flex items-center justify-between gap-3 rounded-xl px-3 py-2" style={{ background: "rgba(248,113,113,0.06)" }}>
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-white truncate">{s.student_name}</p>
                        <p className="text-[11px] truncate" style={{ color: "rgba(255,255,255,0.45)" }}>
                          {s.class_name} · {s.disciplinas}
                        </p>
                      </div>
                      <span className="text-sm font-bold shrink-0" style={{ color: getScoreColor(s.media) }}>{s.media.toFixed(1)}</span>
                    </div>
                  ))}
                </div>
              )}
            </Section>

            {/* Frequência baixa */}
            <Section title="⚠️ Alunos em atenção — frequência" subtitle={`Abaixo de ${minAtt}% de presença (falta justificada conta como presença)`}>
              {data.lowAttendance.length === 0 ? empty("Nenhum aluno com frequência baixa. 🎉") : (
                <div className="space-y-2">
                  {data.lowAttendance.map((s) => (
                    <div key={s.student_id} className="flex items-center justify-between gap-3 rounded-xl px-3 py-2" style={{ background: "rgba(248,113,113,0.06)" }}>
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-white truncate">{s.student_name}</p>
                        <p className="text-[11px]" style={{ color: "rgba(255,255,255,0.45)" }}>
                          {s.class_name} · {s.faltas} falta{s.faltas !== 1 ? "s" : ""} em {s.aulas} aula{s.aulas !== 1 ? "s" : ""}
                        </p>
                      </div>
                      <span className="text-sm font-bold shrink-0" style={{ color: "#f87171" }}>{Math.round(s.frequencia)}%</span>
                    </div>
                  ))}
                </div>
              )}
            </Section>
          </div>
        </>
      )}
    </div>
  );
}
