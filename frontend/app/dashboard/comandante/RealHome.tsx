"use client";

import Link from "next/link";
import { painelApi } from "../../_lib/api";
import { useQuery } from "../../_lib/useQuery";
import { getGreeting, getScoreColor } from "../_lib/dashboardUtils";
import { SuperSchoolPicker, useSuperSchool } from "../_components/SuperSchoolPicker";

interface PainelAdmin {
  today: string;
  school_name: string | null;
  counts: { turmas: number; alunos: number; professores: number; disciplinas: number };
  chamada: { esperadas: number; feitas: number; faltando: { class_name: string; subject_name: string; teacher_name: string | null }[] };
  pendencias: {
    alunos_sem_turma: number; disciplinas_sem_professor: number; turmas_sem_disciplina: number;
    professores_sem_turma: number; turmas_sem_cronograma: number;
  };
  loja: { pedidos_pendentes: number };
  eventos: { id: string; title: string; event_type: string; class_name: string | null; date: string; end_date: string }[];
  comunicados: { id: string; title: string; priority: string; published_at: string; class_name: string | null }[];
  desempenho: { media: number | null; abaixo_media: number; frequencia_baixa: number };
}

const BASE = "/dashboard/comandante";
const card = { background: "rgba(255,255,255,0.03)", border: "1px solid rgba(255,255,255,0.07)" };
const EVENT_ICON: Record<string, string> = {
  prova: "📋", atividade: "📝", feriado: "🏖", evento: "🎉", reuniao: "👥", aula: "📚", recesso: "🌙", outro: "📌",
};
const d12 = (iso: string) => new Date(iso + "T12:00:00");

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
  const { data, loading, error } = useQuery<PainelAdmin>(
    sup.params === null ? null : () => painelApi.admin(sup.params ?? undefined) as Promise<PainelAdmin>, [sup.schoolId]);

  const firstName = fullName.split(" ")[0] || fullName;
  const today = data ? d12(data.today) : null;

  const kpis = data ? [
    { icon: "🚀", label: "Turmas", value: data.counts.turmas, color: "#34d399", href: `${BASE}/turmas` },
    { icon: "👨‍🚀", label: "Alunos", value: data.counts.alunos, color: "#f0c040", href: `${BASE}/alunos` },
    { icon: "👨‍🏫", label: "Professores", value: data.counts.professores, color: "#60a5fa", href: `${BASE}/professores` },
    { icon: "📚", label: "Disciplinas", value: data.counts.disciplinas, color: "#a78bfa", href: `${BASE}/disciplinas` },
  ] : [];

  const p = data?.pendencias;
  const pendencias = p ? [
    { n: p.alunos_sem_turma, text: (n: number) => `${n} aluno${n > 1 ? "s" : ""} sem turma`, href: `${BASE}/vincular-alunos` },
    { n: p.disciplinas_sem_professor, text: (n: number) => `${n} disciplina${n > 1 ? "s" : ""} de turma sem professor ativo`, href: `${BASE}/turmas` },
    { n: p.turmas_sem_disciplina, text: (n: number) => `${n} turma${n > 1 ? "s" : ""} sem disciplinas`, href: `${BASE}/turmas` },
    { n: p.professores_sem_turma, text: (n: number) => `${n} professor${n > 1 ? "es" : ""} sem turma`, href: `${BASE}/professores` },
    { n: p.turmas_sem_cronograma, text: (n: number) => `${n} turma${n > 1 ? "s" : ""} sem cronograma`, href: `${BASE}/cronograma` },
    { n: data!.loja.pedidos_pendentes, text: (n: number) => `${n} pedido${n > 1 ? "s" : ""} da loja para entregar`, href: `${BASE}/loja` },
  ].filter((x) => x.n > 0) : [];

  const ch = data?.chamada;
  const chPct = ch && ch.esperadas ? Math.round((ch.feitas / ch.esperadas) * 100) : 0;

  return (
    <div className="p-6 space-y-6">
      {sup.isSuper && <SuperSchoolPicker schools={sup.schools} value={sup.schoolId} onChange={sup.setSchoolId} error={sup.error} onRetry={sup.retry} />}
      {/* Boas-vindas */}
      <div className="relative rounded-2xl px-6 py-5 overflow-hidden"
        style={{ background: "linear-gradient(135deg,#1b3a8f,#0a1638)", border: "1px solid rgba(240,192,64,0.2)" }}>
        <div className="absolute right-6 top-1/2 -translate-y-1/2 opacity-10 text-9xl pointer-events-none select-none" aria-hidden="true">🏛</div>
        <p className="text-sm" style={{ color: "rgba(240,192,64,0.7)" }}>
          {getGreeting()}, {firstName}{data?.school_name ? ` · ${data.school_name}` : ""}
        </p>
        <h2 className="text-2xl font-bold text-white mt-0.5" style={{ fontFamily: "'Space Grotesk',sans-serif" }}>Base de Operações</h2>
        {today && (
          <p className="text-xs mt-1" style={{ color: "rgba(255,255,255,0.45)" }}>
            {today.toLocaleDateString("pt-BR", { weekday: "long", day: "numeric", month: "long", year: "numeric" })}
          </p>
        )}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mt-4">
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
      {loading && !data && <p className="text-sm" style={{ color: "rgba(255,255,255,0.4)" }}>Carregando o painel...</p>}

      {data && (
        <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
          <div className="xl:col-span-2 space-y-6">
            {/* Chamadas de hoje */}
            <section>
              <SectionTitle icon="📝" title="Chamadas de hoje" />
              <div className="rounded-2xl p-5" style={card}>
                {ch && ch.esperadas === 0 ? (
                  <p className="text-sm" style={{ color: "rgba(255,255,255,0.45)" }}>Nenhuma aula prevista para hoje.</p>
                ) : ch && (
                  <>
                    <div className="flex items-end justify-between gap-3">
                      <div>
                        <p className="text-3xl font-bold" style={{ color: chPct === 100 ? "#34d399" : chPct >= 50 ? "#fbbf24" : "#f87171", fontFamily: "'Space Grotesk',sans-serif" }}>
                          {ch.feitas}/{ch.esperadas}
                        </p>
                        <p className="text-xs" style={{ color: "rgba(255,255,255,0.45)" }}>chamadas registradas</p>
                      </div>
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
                        {ch.faltando.length > 6 && (
                          <p className="text-xs" style={{ color: "rgba(255,255,255,0.4)" }}>e mais {ch.faltando.length - 6}...</p>
                        )}
                      </div>
                    )}
                  </>
                )}
              </div>
            </section>

            {/* Desempenho */}
            <section>
              <SectionTitle icon="📊" title="Desempenho da unidade" href={`${BASE}/relatorios`} linkLabel="Relatórios →" />
              <div className="grid grid-cols-3 gap-3">
                {[
                  { label: "Média geral", value: data.desempenho.media != null ? data.desempenho.media.toFixed(1) : "—",
                    color: data.desempenho.media != null ? getScoreColor(data.desempenho.media) : "rgba(255,255,255,0.3)" },
                  { label: "Alunos com média < 70", value: String(data.desempenho.abaixo_media),
                    color: data.desempenho.abaixo_media ? "#f87171" : "#34d399" },
                  { label: "Frequência < 75%", value: String(data.desempenho.frequencia_baixa),
                    color: data.desempenho.frequencia_baixa ? "#f87171" : "#34d399" },
                ].map((s) => (
                  <Link key={s.label} href={`${BASE}/relatorios`} className="rounded-2xl px-4 py-4 transition-colors hover:bg-white/5" style={card}>
                    <p className="text-2xl font-bold" style={{ color: s.color, fontFamily: "'Space Grotesk',sans-serif" }}>{s.value}</p>
                    <p className="text-[11px] mt-1" style={{ color: "rgba(255,255,255,0.45)" }}>{s.label}</p>
                  </Link>
                ))}
              </div>
            </section>

            {/* Pendências */}
            <section>
              <SectionTitle icon="🧩" title="Pendências" />
              {pendencias.length === 0 ? (
                <div className="rounded-2xl px-5 py-5 text-center" style={card}>
                  <p className="text-sm font-semibold" style={{ color: "#34d399" }}>✓ Nenhuma pendência de cadastro</p>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {pendencias.map((x) => (
                    <Link key={x.href + x.n} href={x.href}
                      className="flex items-center justify-between gap-3 px-4 py-3 rounded-xl transition-colors hover:bg-white/5"
                      style={{ background: "rgba(251,191,36,0.06)", border: "1px solid rgba(251,191,36,0.2)" }}>
                      <span className="text-sm" style={{ color: "#fbbf24" }}>⚠ {x.text(x.n)}</span>
                      <span className="text-xs shrink-0" style={{ color: "rgba(255,255,255,0.4)" }}>Resolver →</span>
                    </Link>
                  ))}
                </div>
              )}
            </section>
          </div>

          {/* Coluna lateral */}
          <div className="space-y-6">
            <section>
              <SectionTitle icon="🗓" title="Próximos eventos" href={`${BASE}/calendario`} />
              {data.eventos.length === 0 ? (
                <div className="rounded-2xl px-5 py-5 text-center text-xs" style={{ ...card, color: "rgba(255,255,255,0.4)" }}>
                  Nenhum evento agendado. <Link href={`${BASE}/calendario`} className="underline">Adicionar</Link>
                </div>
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
                          <p className="text-[11px]" style={{ color: "rgba(255,255,255,0.4)" }}>
                            {isToday ? "Hoje · " : ""}{e.class_name ?? "Escola toda"}
                          </p>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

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
              <SectionTitle icon="⚡" title="Atalhos" />
              <div className="grid grid-cols-2 gap-2">
                {[
                  { icon: "👨‍🚀", label: "Matricular aluno", href: `${BASE}/alunos` },
                  { icon: "📢", label: "Novo comunicado", href: `${BASE}/comunicados` },
                  { icon: "🗓", label: "Novo evento", href: `${BASE}/calendario` },
                  { icon: "📅", label: "Cronograma", href: `${BASE}/cronograma` },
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
