"use client";

import { useState } from "react";
import { relatoriosApi } from "../../../_lib/api";
import { useQuery } from "../../../_lib/useQuery";
import { getScoreColor } from "../../_lib/dashboardUtils";
import YearButtons from "../../_components/YearButtons";

interface Resumo { media: number | null; alunos_avaliados: number; alunos_abaixo: number; alunos_total: number; frequencia: number | null; }
interface ClassAvg { class_id: string; class_name: string; alunos: number; media: number | null; abaixo: number; frequencia: number | null; }
interface SubjectAvg { subject_id: string; subject_name: string; color: string; media: number | null; abaixo: number; }
interface AtRisk { student_id: string; student_name: string; class_name: string; media: number; disciplinas_abaixo: number; disciplinas: string | null; }
interface LowAtt { student_id: string; student_name: string; class_name: string; faltas: number; aulas: number; frequencia: number; }

interface DesempenhoData {
  years?: number[];
  year?: number | null;
  passing: number;
  minAttendance: number;
  resumo: Resumo;
  classAverages: ClassAvg[];
  subjectAverages: SubjectAvg[];
  atRiskStudents: AtRisk[];
  lowAttendance: LowAtt[];
}

const fmt = (v: number | null | undefined) => (v === null || v === undefined ? "—" : Number(v).toFixed(1));
const color = (v: number | null | undefined) => (v === null || v === undefined ? "rgba(255,255,255,0.3)" : getScoreColor(Number(v)));
const initials = (name: string) => name.split(" ").filter(Boolean).map((n) => n[0]).join("").slice(0, 2).toUpperCase();

/** Sugestões automáticas a partir dos números (regras simples, sem IA). */
function recomendacoes(cls: ClassAvg, risk: AtRisk[], low: LowAtt[], passing: number, minAtt: number) {
  const out: string[] = [];
  if (cls.media !== null && cls.media < passing) out.push(`A média da turma (${fmt(cls.media)}) está abaixo de ${passing}: vale revisar o planejamento com os professores.`);
  if (risk.length > 0) out.push(`${risk.length} aluno(s) com média abaixo de ${passing} em alguma disciplina: considere reforço e recuperação paralela.`);
  if (low.length > 0) out.push(`${low.length} aluno(s) com frequência abaixo de ${minAtt}%: contate as famílias.`);
  if (cls.media === null) out.push("Ainda não há notas lançadas nesta turma.");
  if (out.length === 0) out.push("Turma sem alertas no momento. 👏");
  return out;
}

export default function DesempenhoPage() {
  const [bimester, setBimester] = useState("");
  const [year, setYear] = useState<number | null>(null);
  const [expandedClass, setExpandedClass] = useState<string | null>(null);

  const { data, loading, error } = useQuery<DesempenhoData>(
    () => relatoriosApi.desempenho({
      ...(bimester ? { bimester } : {}),
      ...(year ? { year: String(year) } : {}),
    }) as Promise<DesempenhoData>,
    [bimester, year]
  );

  const passing = data?.passing ?? 70;
  const minAtt = data?.minAttendance ?? 75;
  const r = data?.resumo;

  return (
    <div className="p-6 space-y-6">
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-2xl flex items-center justify-center text-2xl" style={{ background: "rgba(139,92,246,0.15)" }}>📊</div>
          <div>
            <h1 className="text-2xl font-bold text-white" style={{ fontFamily: "'Space Grotesk',sans-serif" }}>Análise de Desempenho</h1>
            <p className="text-sm mt-0.5" style={{ color: "rgba(255,255,255,0.4)" }}>
              Diagnóstico por turma, disciplina e alunos que precisam de atenção
            </p>
          </div>
        </div>
        <select value={bimester} onChange={(e) => { setBimester(e.target.value); setExpandedClass(null); }}
          className="px-3 py-2.5 rounded-xl text-sm text-white outline-none"
          style={{ background: "rgba(255,255,255,0.06)", border: "1px solid rgba(255,255,255,0.1)" }}>
          <option value="" style={{ background: "#0a1638" }}>Ano todo</option>
          {[1, 2, 3, 4].map((b) => <option key={b} value={b} style={{ background: "#0a1638" }}>{b}º bimestre</option>)}
        </select>
      </div>

      <YearButtons years={data?.years ?? []} shown={data?.year ?? null} onPick={(y) => { setYear(y); setExpandedClass(null); }} />

      {/* KPIs */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        {[
          { icon: "👨‍🚀", label: "Alunos avaliados", value: r ? `${r.alunos_avaliados}/${r.alunos_total}` : "…", color: "#60a5fa" },
          { icon: "📊", label: "Média geral", value: r ? fmt(r.media) : "…", color: color(r?.media) },
          { icon: "⚠️", label: `Média abaixo de ${passing}`, value: r ? r.alunos_abaixo : "…", color: r && r.alunos_abaixo > 0 ? "#f87171" : "#34d399" },
          { icon: "📅", label: "Frequência", value: r ? (r.frequencia === null ? "—" : `${fmt(r.frequencia)}%`) : "…",
            color: r?.frequencia == null ? "rgba(255,255,255,0.3)" : r.frequencia < minAtt ? "#f87171" : "#34d399" },
        ].map((s) => (
          <div key={s.label} className="flex flex-col items-center py-3 rounded-xl"
            style={{ background: "rgba(255,255,255,0.04)", border: "1px solid rgba(255,255,255,0.07)" }}>
            <span className="text-xl mb-1">{s.icon}</span>
            <p className="text-xl font-bold" style={{ color: s.color, fontFamily: "'Space Grotesk',sans-serif" }}>{s.value}</p>
            <p className="text-xs mt-0.5 text-center" style={{ color: "rgba(255,255,255,0.35)" }}>{s.label}</p>
          </div>
        ))}
      </div>

      {loading && (
        <div className="text-center py-10">
          <div className="w-8 h-8 border-2 border-t-transparent rounded-full animate-spin mx-auto" style={{ borderColor: "#a78bfa", borderTopColor: "transparent" }} />
        </div>
      )}
      {error && <p className="text-sm text-center py-6" style={{ color: "#f87171" }}>{error}</p>}

      {!loading && data && (
        <>
          {/* Por disciplina */}
          <section>
            <h2 className="text-sm font-bold text-white mb-3">Desempenho por Disciplina</h2>
            {data.subjectAverages.length === 0 ? (
              <p className="text-sm" style={{ color: "rgba(255,255,255,0.4)" }}>Nenhuma nota lançada {bimester ? "neste bimestre" : "ainda"}.</p>
            ) : (
              <div className="space-y-2">
                {data.subjectAverages.map((sub) => (
                  <div key={sub.subject_id} className="flex items-center gap-3 px-4 py-3 rounded-xl"
                    style={{ background: "rgba(255,255,255,0.03)", border: "1px solid rgba(255,255,255,0.07)" }}>
                    <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: sub.color }} />
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between mb-1">
                        <p className="text-sm font-semibold text-white">{sub.subject_name}</p>
                        <span className="text-sm font-bold" style={{ color: color(sub.media) }}>{fmt(sub.media)}</span>
                      </div>
                      <div className="h-1.5 rounded-full" style={{ background: "rgba(255,255,255,0.07)" }}>
                        <div className="h-1.5 rounded-full" style={{ width: `${Math.min(100, Number(sub.media ?? 0))}%`, background: color(sub.media) }} />
                      </div>
                    </div>
                    {sub.abaixo > 0 && (
                      <span className="text-xs shrink-0" style={{ color: "#f87171" }}>⚠️ {sub.abaixo} abaixo de {passing}</span>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Por turma */}
          <section>
            <h2 className="text-sm font-bold text-white mb-3">Análise por Turma</h2>
            {data.classAverages.length === 0 ? (
              <p className="text-sm" style={{ color: "rgba(255,255,255,0.4)" }}>Nenhuma turma ativa.</p>
            ) : (
              <div className="space-y-3">
                {data.classAverages.map((cls) => {
                  const risk = data.atRiskStudents.filter((s) => s.class_name === cls.class_name);
                  const low = data.lowAttendance.filter((s) => s.class_name === cls.class_name);
                  const open = expandedClass === cls.class_id;
                  return (
                    <div key={cls.class_id} className="rounded-2xl overflow-hidden"
                      style={{ background: "rgba(255,255,255,0.03)", border: "1px solid rgba(255,255,255,0.07)" }}>
                      <button className="w-full px-4 py-4 text-left flex items-center gap-3"
                        onClick={() => setExpandedClass(open ? null : cls.class_id)}>
                        <div className="flex-1 min-w-0">
                          <p className="text-sm font-semibold text-white">{cls.class_name}</p>
                          <p className="text-xs" style={{ color: "rgba(255,255,255,0.4)" }}>
                            {cls.alunos} aluno{cls.alunos === 1 ? "" : "s"}
                            {" · "}{cls.abaixo} abaixo de {passing}
                            {" · "}frequência {cls.frequencia === null ? "—" : `${fmt(cls.frequencia)}%`}
                          </p>
                        </div>
                        <p className="text-base font-bold shrink-0" style={{ color: color(cls.media) }}>{fmt(cls.media)}</p>
                        <span className="text-xs ml-2" style={{ color: "rgba(255,255,255,0.3)" }}>{open ? "▲" : "▼"}</span>
                      </button>

                      {open && (
                        <div className="px-4 pb-4 pt-3 border-t space-y-3" style={{ borderColor: "rgba(255,255,255,0.07)" }}>
                          {risk.length > 0 && (
                            <div>
                              <p className="text-xs font-bold uppercase tracking-widest mb-2" style={{ color: "#f87171" }}>Média abaixo de {passing}</p>
                              <div className="space-y-2">
                                {risk.map((s) => <RiskRow key={s.student_id} s={s} />)}
                              </div>
                            </div>
                          )}
                          {low.length > 0 && (
                            <div>
                              <p className="text-xs font-bold uppercase tracking-widest mb-2" style={{ color: "#fbbf24" }}>Frequência abaixo de {minAtt}%</p>
                              <div className="space-y-2">
                                {low.map((s) => <LowRow key={s.student_id} s={s} />)}
                              </div>
                            </div>
                          )}
                          <div className="px-3 py-3 rounded-xl flex gap-2"
                            style={{ background: "rgba(139,92,246,0.08)", border: "1px solid rgba(139,92,246,0.2)" }}>
                            <span>💡</span>
                            <div>
                              <p className="text-xs font-bold" style={{ color: "#a78bfa" }}>Sugestões</p>
                              <ul className="text-xs mt-0.5 space-y-0.5 list-disc pl-4" style={{ color: "rgba(255,255,255,0.6)" }}>
                                {recomendacoes(cls, risk, low, passing, minAtt).map((t) => <li key={t}>{t}</li>)}
                              </ul>
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Visão geral dos alunos em atenção */}
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
            <section>
              <h2 className="text-sm font-bold text-white mb-3">⚠️ Alunos com média abaixo de {passing}</h2>
              {data.atRiskStudents.length === 0 ? (
                <p className="text-sm" style={{ color: "rgba(255,255,255,0.4)" }}>✅ Nenhum aluno nessa situação.</p>
              ) : (
                <div className="space-y-2">{data.atRiskStudents.slice(0, 15).map((s) => <RiskRow key={s.student_id} s={s} showClass />)}</div>
              )}
            </section>
            <section>
              <h2 className="text-sm font-bold text-white mb-3">📅 Frequência abaixo de {minAtt}%</h2>
              {data.lowAttendance.length === 0 ? (
                <p className="text-sm" style={{ color: "rgba(255,255,255,0.4)" }}>✅ Nenhum aluno nessa situação.</p>
              ) : (
                <div className="space-y-2">{data.lowAttendance.slice(0, 15).map((s) => <LowRow key={s.student_id} s={s} showClass />)}</div>
              )}
            </section>
          </div>
        </>
      )}
    </div>
  );
}

function RiskRow({ s, showClass }: { s: AtRisk; showClass?: boolean }) {
  return (
    <div className="flex items-center gap-3 px-3 py-2 rounded-xl"
      style={{ background: "rgba(248,113,113,0.07)", border: "1px solid rgba(248,113,113,0.2)" }}>
      <div className="w-8 h-8 rounded-full flex items-center justify-center text-xs font-bold shrink-0"
        style={{ background: "rgba(248,113,113,0.2)", color: "#f87171" }}>{initials(s.student_name)}</div>
      <div className="flex-1 min-w-0">
        <p className="text-sm text-white truncate">{s.student_name}</p>
        <p className="text-xs truncate" style={{ color: "rgba(255,255,255,0.4)" }}>
          {showClass ? `${s.class_name} · ` : ""}{s.disciplinas ?? `${s.disciplinas_abaixo} disciplina(s)`}
        </p>
      </div>
      <span className="text-sm font-bold shrink-0" style={{ color: getScoreColor(s.media) }}>{fmt(s.media)}</span>
    </div>
  );
}

function LowRow({ s, showClass }: { s: LowAtt; showClass?: boolean }) {
  return (
    <div className="flex items-center gap-3 px-3 py-2 rounded-xl"
      style={{ background: "rgba(251,191,36,0.06)", border: "1px solid rgba(251,191,36,0.2)" }}>
      <div className="w-8 h-8 rounded-full flex items-center justify-center text-xs font-bold shrink-0"
        style={{ background: "rgba(251,191,36,0.15)", color: "#fbbf24" }}>{initials(s.student_name)}</div>
      <div className="flex-1 min-w-0">
        <p className="text-sm text-white truncate">{s.student_name}</p>
        <p className="text-xs truncate" style={{ color: "rgba(255,255,255,0.4)" }}>
          {showClass ? `${s.class_name} · ` : ""}{s.faltas} falta{s.faltas === 1 ? "" : "s"} em {s.aulas} aula{s.aulas === 1 ? "" : "s"}
        </p>
      </div>
      <span className="text-sm font-bold shrink-0" style={{ color: "#fbbf24" }}>{fmt(s.frequencia)}%</span>
    </div>
  );
}
