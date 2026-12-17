"use client";

import Link from "next/link";
import { painelApi, relatoriosApi } from "../../_lib/api";
import { useQuery } from "../../_lib/useQuery";
import LoadError from "../_components/LoadError";
import { getGreeting, getScoreColor } from "../_lib/dashboardUtils";
import { SuperSchoolPicker, useSuperSchool } from "../_components/SuperSchoolPicker";

// Mesmo painel da unidade usado pelo admin (GET /painel/admin), com foco pedagógico
interface Painel {
  today: string;
  school_name: string | null;
  counts: { turmas: number; alunos: number; professores: number; disciplinas: number };
  chamada: { esperadas: number; feitas: number; faltando: { class_name: string; subject_name: string; teacher_name: string | null }[] };
  eventos: { id: string; title: string; event_type: string; class_name: string | null; date: string; end_date: string }[];
  comunicados: { id: string; title: string; priority: string; published_at: string; class_name: string | null }[];
  desempenho: { media: number | null; abaixo_media: number; frequencia_baixa: number };
}

interface Desempenho {
  passing: number;
  minAttendance: number;
  classAverages: { class_id: string; class_name: string; alunos: number; media: number | null; abaixo: number; frequencia: number | null }[];
  atRiskStudents: { student_id: string; student_name: string; class_name: string; media: number; disciplinas: string | null }[];
  lowAttendance: { student_id: string; student_name: string; class_name: string; frequencia: number }[];
}

const BASE = "/dashboard/navegador";
const card = { background: "rgba(255,255,255,0.03)", border: "1px solid rgba(255,255,255,0.07)" };
const EVENT_ICON: Record<string, string> = {
  prova: "📋", atividade: "📝", feriado: "🏖", evento: "🎉", reuniao: "👥", aula: "📚", recesso: "🌙", outro: "📌",
};
const d12 = (iso: string) => new Date(iso + "T12:00:00");
const fmt = (v: number | null | undefined) => (v === null || v === undefined ? "—" : Number(v).toFixed(1));

function SectionTitle({ icon, title, href, linkLabel = "Ver tudo →" }: { icon: string; title: string; href?: string; linkLabel?: string }) {
  return (
    <div className="flex items-center justify-between mb-3">
      <div className="flex items-center gap-2">
        <span className="text-base">{icon}</span>
        <h3 className="text-sm font-bold text-white">{title}</h3>
      </div>
      {href && (
        <Link href={href} className="text-xs font-medium hover:text-[#f0c040] transition-colors" style={{ color: "rgba(255,255,255,0.4)" }}>
          {linkLabel}
        </Link>
      )}
    </div>
  );
}

export default function RealHome({ fullName }: { fullName: string }) {
  const sup = useSuperSchool();
  const { data, loading, error } = useQuery<Painel>(
    sup.params === null ? null : () => painelApi.admin(sup.params ?? undefined) as Promise<Painel>, [sup.schoolId]);
  const { data: desemp, error: desempError, refetch: retryDesemp } = useQuery<Desempenho>(
    sup.params === null ? null : () => relatoriosApi.desempenho(sup.params ?? undefined) as Promise<Desempenho>, [sup.schoolId]);

  const firstName = fullName.split(" ")[0] || fullName;
  const today = data ? d12(data.today) : null;
  const passing = desemp?.passing ?? 70;
  const minAtt = desemp?.minAttendance ?? 75;

  const ch = data?.chamada;
  const chPct = ch && ch.esperadas ? Math.round((ch.feitas / ch.esperadas) * 100) : 0;

  // Turmas que pedem mais atenção: menor média primeiro (sem notas ficam no fim)
  const turmas = [...(desemp?.classAverages ?? [])].sort((a, b) => (a.media ?? 999) - (b.media ?? 999));

  const kpis = data ? [
    { icon: "🚀", label: "Turmas", value: String(data.counts.turmas), color: "#34d399", href: `${BASE}/turmas` },
    { icon: "👨‍🚀", label: "Alunos", value: String(data.counts.alunos), color: "#f0c040", href: `${BASE}/desempenho` },
    { icon: "📊", label: "Média geral", value: fmt(data.desempenho.media),
      color: data.desempenho.media != null ? getScoreColor(data.desempenho.media) : "rgba(255,255,255,0.4)", href: `${BASE}/desempenho` },
    { icon: "⚠️", label: `Média < ${passing}`, value: String(data.desempenho.abaixo_media),
      color: data.desempenho.abaixo_media ? "#f87171" : "#34d399", href: `${BASE}/desempenho` },
    { icon: "📅", label: `Frequência < ${minAtt}%`, value: String(data.desempenho.frequencia_baixa),
      color: data.desempenho.frequencia_baixa ? "#f87171" : "#34d399", href: `${BASE}/desempenho` },
  ] : [];

  return (
    <div className="p-6 space-y-6">
      {sup.isSuper && <SuperSchoolPicker schools={sup.schools} value={sup.schoolId} onChange={sup.setSchoolId} error={sup.error} onRetry={sup.retry} />}
      <div className="relative rounded-2xl px-6 py-5 overflow-hidden"
        style={{ background: "linear-gradient(135deg,#1b3a8f,#0a1638)", border: "1px solid rgba(240,192,64,0.2)" }}>
        <div className="absolute right-6 top-1/2 -translate-y-1/2 opacity-10 text-9xl pointer-events-none select-none" aria-hidden="true">🧭</div>
        <p className="text-sm" style={{ color: "rgba(240,192,64,0.7)" }}>
          {getGreeting()}, {firstName}{data?.school_name ? ` · ${data.school_name}` : ""}
        </p>
        <h2 className="text-2xl font-bold text-white mt-0.5" style={{ fontFamily: "'Space Grotesk',sans-serif" }}>Centro de Navegação</h2>
        {today && (
          <p className="text-xs mt-1" style={{ color: "rgba(255,255,255,0.45)" }}>
            {today.toLocaleDateString("pt-BR", { weekday: "long", day: "numeric", month: "long", year: "numeric" })}
          </p>
        )}
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 mt-4">
          {kpis.map((k) => (
            <Link key={k.label} href={k.href} className="flex items-center gap-2.5 px-3 py-2.5 rounded-xl transition-colors hover:bg-white/15"
              style={{ background: "rgba(255,255,255,0.08)" }}>
              <span className="text-xl">{k.icon}</span>
              <div>
                <p className="text-lg font-bold leading-none" style={{ color: k.color, fontFamily: "'Space Grotesk',sans-serif" }}>{k.value}</p>
                <p className="text-[10px] mt-1" style={{ color: "rgba(255,255,255,0.5)" }}>{k.label}</p>
              </div>
            </Link>
          ))}
        </div>
      </div>

      {error && <div className="rounded-xl px-4 py-3 text-sm" style={{ background: "rgba(248,113,113,0.1)", color: "#f87171" }}>{error}</div>}
      {desempError && !desemp && <LoadError compact what="o desempenho dos alunos" error={desempError} onRetry={retryDesemp} />}
      {loading && !data && <p className="text-sm" style={{ color: "rgba(255,255,255,0.4)" }}>Carregando o painel...</p>}

      {data && (
        <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
          <div className="xl:col-span-2 space-y-6">
            {/* Alunos em atenção */}
            <section>
              <SectionTitle icon="🚨" title="Alunos que precisam de atenção" href={`${BASE}/desempenho`} linkLabel="Análise completa →" />
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div className="rounded-2xl p-4 space-y-2" style={{ background: "rgba(248,113,113,0.05)", border: "1px solid rgba(248,113,113,0.18)" }}>
                  <p className="text-xs font-bold uppercase tracking-widest" style={{ color: "#f87171" }}>Média abaixo de {passing}</p>
                  {!desemp ? <p className="text-xs" style={{ color: "rgba(255,255,255,0.4)" }}>{desempError ? "—" : "Carregando…"}</p>
                    : desemp.atRiskStudents.length === 0 ? <p className="text-xs" style={{ color: "#34d399" }}>✅ Nenhum aluno</p>
                    : desemp.atRiskStudents.slice(0, 5).map((s) => (
                      <div key={s.student_id} className="flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-sm text-white truncate">{s.student_name}</p>
                          <p className="text-[11px] truncate" style={{ color: "rgba(255,255,255,0.4)" }}>{s.class_name}{s.disciplinas ? ` · ${s.disciplinas}` : ""}</p>
                        </div>
                        <span className="text-sm font-bold shrink-0" style={{ color: getScoreColor(s.media) }}>{fmt(s.media)}</span>
                      </div>
                    ))}
                </div>
                <div className="rounded-2xl p-4 space-y-2" style={{ background: "rgba(251,191,36,0.05)", border: "1px solid rgba(251,191,36,0.18)" }}>
                  <p className="text-xs font-bold uppercase tracking-widest" style={{ color: "#fbbf24" }}>Frequência abaixo de {minAtt}%</p>
                  {!desemp ? <p className="text-xs" style={{ color: "rgba(255,255,255,0.4)" }}>{desempError ? "—" : "Carregando…"}</p>
                    : desemp.lowAttendance.length === 0 ? <p className="text-xs" style={{ color: "#34d399" }}>✅ Nenhum aluno</p>
                    : desemp.lowAttendance.slice(0, 5).map((s) => (
                      <div key={s.student_id} className="flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-sm text-white truncate">{s.student_name}</p>
                          <p className="text-[11px] truncate" style={{ color: "rgba(255,255,255,0.4)" }}>{s.class_name}</p>
                        </div>
                        <span className="text-sm font-bold shrink-0" style={{ color: "#fbbf24" }}>{fmt(s.frequencia)}%</span>
                      </div>
                    ))}
                </div>
              </div>
            </section>

            {/* Turmas */}
            <section>
              <SectionTitle icon="🚀" title="Turmas" href={`${BASE}/turmas`} />
              {turmas.length === 0 ? (
                <div className="rounded-2xl px-5 py-5 text-center text-xs" style={{ ...card, color: "rgba(255,255,255,0.4)" }}>Nenhuma turma ativa.</div>
              ) : (
                <div className="space-y-2">
                  {turmas.slice(0, 6).map((t) => (
                    <Link key={t.class_id} href={`${BASE}/turmas/${t.class_id}`}
                      className="flex items-center gap-3 px-4 py-3 rounded-xl transition-colors hover:bg-white/5" style={card}>
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-semibold text-white truncate">{t.class_name}</p>
                        <p className="text-[11px]" style={{ color: "rgba(255,255,255,0.4)" }}>
                          {t.alunos} aluno{t.alunos === 1 ? "" : "s"} · {t.abaixo} abaixo de {passing} · frequência {t.frequencia == null ? "—" : `${fmt(t.frequencia)}%`}
                        </p>
                      </div>
                      <div className="text-right shrink-0">
                        <p className="text-base font-bold" style={{ color: t.media != null ? getScoreColor(t.media) : "rgba(255,255,255,0.25)" }}>{fmt(t.media)}</p>
                        <p className="text-[10px]" style={{ color: "rgba(255,255,255,0.3)" }}>média</p>
                      </div>
                    </Link>
                  ))}
                </div>
              )}
            </section>

            {/* Chamadas de hoje */}
            <section>
              <SectionTitle icon="📝" title="Chamadas de hoje" />
              <div className="rounded-2xl p-5" style={card}>
                {ch && ch.esperadas === 0 ? (
                  <p className="text-sm" style={{ color: "rgba(255,255,255,0.45)" }}>Nenhuma aula prevista para hoje.</p>
                ) : ch && (
                  <>
                    <div className="flex items-end justify-between gap-3">
                      <p className="text-3xl font-bold" style={{ color: chPct === 100 ? "#34d399" : chPct >= 50 ? "#fbbf24" : "#f87171", fontFamily: "'Space Grotesk',sans-serif" }}>
                        {ch.feitas}/{ch.esperadas}
                      </p>
                      {chPct === 100 && <span className="text-sm font-semibold" style={{ color: "#34d399" }}>✓ Tudo registrado</span>}
                    </div>
                    <div className="w-full h-2 rounded-full mt-3" style={{ background: "rgba(255,255,255,0.08)" }}>
                      <div className="h-2 rounded-full" style={{ width: `${chPct}%`, background: chPct === 100 ? "#34d399" : "#f0c040" }} />
                    </div>
                    {ch.faltando.length > 0 && (
                      <div className="mt-4 space-y-1.5">
                        <p className="text-xs font-semibold" style={{ color: "rgba(255,255,255,0.5)" }}>Ainda sem chamada:</p>
                        {ch.faltando.slice(0, 6).map((f, i) => (
                          <p key={i} className="text-xs" style={{ color: "rgba(255,255,255,0.7)" }}>
                            • {f.class_name} — {f.subject_name}
                            <span style={{ color: "rgba(255,255,255,0.4)" }}>{f.teacher_name ? ` (${f.teacher_name})` : " (sem professor)"}</span>
                          </p>
                        ))}
                        {ch.faltando.length > 6 && <p className="text-xs" style={{ color: "rgba(255,255,255,0.4)" }}>e mais {ch.faltando.length - 6}...</p>}
                      </div>
                    )}
                  </>
                )}
              </div>
            </section>
          </div>

          <div className="space-y-6">
            <section>
              <SectionTitle icon="📢" title="Comunicados no ar" href={`${BASE}/comunicados`} />
              {data.comunicados.length === 0 ? (
                <div className="rounded-2xl px-5 py-5 text-center text-xs" style={{ ...card, color: "rgba(255,255,255,0.4)" }}>
                  Nenhum comunicado no ar. <Link href={`${BASE}/comunicados`} className="underline">Publicar</Link>
                </div>
              ) : (
                <div className="space-y-2">
                  {data.comunicados.map((c) => (
                    <Link key={c.id} href={`${BASE}/comunicados`} className="block px-4 py-3 rounded-xl transition-colors hover:bg-white/5" style={card}>
                      <p className="text-sm font-semibold text-white truncate">
                        {c.priority === "urgente" ? "🚨 " : c.priority === "informativo" ? "ℹ️ " : "📢 "}{c.title}
                      </p>
                      <p className="text-[11px]" style={{ color: "rgba(255,255,255,0.4)" }}>
                        {new Date(c.published_at).toLocaleDateString("pt-BR", { day: "2-digit", month: "short" })} · {c.class_name ?? "Escola toda"}
                      </p>
                    </Link>
                  ))}
                </div>
              )}
            </section>

            <section>
              <SectionTitle icon="🗓" title="Próximos eventos" />
              {data.eventos.length === 0 ? (
                <div className="rounded-2xl px-5 py-5 text-center text-xs" style={{ ...card, color: "rgba(255,255,255,0.4)" }}>Nenhum evento agendado.</div>
              ) : (
                <div className="space-y-2">
                  {data.eventos.map((e) => {
                    const isToday = e.date <= data.today && e.end_date >= data.today;
                    return (
                      <div key={e.id} className="flex items-center gap-3 px-4 py-3 rounded-xl" style={card}>
                        <div className="w-10 h-10 rounded-xl flex flex-col items-center justify-center shrink-0" style={{ background: "rgba(240,192,64,0.1)" }}>
                          <p className="text-sm font-bold leading-none" style={{ color: "#f0c040" }}>{d12(e.date).getDate()}</p>
                          <p className="leading-none mt-0.5" style={{ color: "rgba(240,192,64,0.6)", fontSize: "9px" }}>
                            {d12(e.date).toLocaleString("pt-BR", { month: "short" }).toUpperCase().replace(".", "")}
                          </p>
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-semibold text-white truncate">{EVENT_ICON[e.event_type] ?? "📌"} {e.title}</p>
                          <p className="text-[11px]" style={{ color: "rgba(255,255,255,0.4)" }}>{isToday ? "Hoje · " : ""}{e.class_name ?? "Escola toda"}</p>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            <section>
              <SectionTitle icon="⚡" title="Atalhos" />
              <div className="grid grid-cols-2 gap-2">
                {[
                  { icon: "📢", label: "Novo comunicado", href: `${BASE}/comunicados` },
                  { icon: "📊", label: "Desempenho", href: `${BASE}/desempenho` },
                  { icon: "🎯", label: "BNCC", href: `${BASE}/bncc` },
                  { icon: "📋", label: "Expedições", href: `${BASE}/atividades` },
                ].map((a) => (
                  <Link key={a.label} href={a.href} className="flex items-center gap-2 px-3 py-2.5 rounded-xl text-xs font-semibold text-white transition-colors hover:bg-white/10" style={card}>
                    <span>{a.icon}</span>{a.label}
                  </Link>
                ))}
              </div>
            </section>
          </div>
        </div>
      )}
    </div>
  );
}
