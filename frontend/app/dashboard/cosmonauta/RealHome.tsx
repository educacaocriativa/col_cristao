"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { painelApi } from "../../_lib/api";
import { useQuery } from "../../_lib/useQuery";
import UpcomingEvents from "../_components/UpcomingEvents";
import { getGreeting, getScoreColor } from "../_lib/dashboardUtils";

interface Painel {
  coins: { balance: number; total_earned: number };
  subjects: { id: string; name: string; color: string | null; icon: string | null; teacher_name: string | null; pending: number }[];
  pendentes: {
    total: number;
    items: {
      id: string; title: string; activity_type: string; available_until: string | null; max_score: number | null;
      subject_name: string; subject_color: string | null; status: string | null;
    }[];
  };
  trilhas: {
    id: string; title: string; subject_id: string | null; subject_name: string | null;
    subject_color: string | null; subject_icon: string | null; step_count: number; completed_steps: number;
  }[];
  media: number | null;
  frequencia: { total: number; faltas: number; percentual: number } | null;
  comunicados: { id: string; title: string; content: string; priority: string; published_at: string; class_name: string | null; creator_name: string }[];
}

const TYPE_ICON: Record<string, string> = { prova: "📝", atividade: "📋", simulado: "🎯", tarefa: "✏️", leitura: "📖" };
const PRIORITY: Record<string, { label: string; color: string }> = {
  urgente:     { label: "Urgente", color: "#f87171" },
  informativo: { label: "Info",    color: "#60a5fa" },
  normal:      { label: "Aviso",   color: "rgba(255,255,255,0.5)" },
};

const card = { background: "rgba(255,255,255,0.03)", border: "1px solid rgba(255,255,255,0.07)" };

function freqColor(p: number) {
  if (p >= 90) return "#34d399";
  if (p >= 75) return "#fbbf24";
  return "#f87171";
}

function prazo(until: string | null): { text: string; color: string } {
  if (!until) return { text: "Sem prazo", color: "rgba(255,255,255,0.35)" };
  const d = new Date(until);
  const diffDays = Math.ceil((d.getTime() - Date.now()) / 86400000);
  const date = d.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" });
  if (diffDays < 0) return { text: `Prazo encerrado (${date})`, color: "#f87171" };
  if (diffDays === 0) return { text: "Entrega hoje!", color: "#f87171" };
  if (diffDays <= 3) return { text: `Até ${date} · faltam ${diffDays} dia${diffDays > 1 ? "s" : ""}`, color: "#fbbf24" };
  return { text: `Até ${date}`, color: "rgba(255,255,255,0.45)" };
}

function SectionTitle({ icon, title, href, linkLabel = "Ver todas →", badge }: {
  icon: string; title: string; href?: string; linkLabel?: string; badge?: number;
}) {
  return (
    <div className="flex items-center justify-between mb-3">
      <div className="flex items-center gap-2">
        <span className="text-base">{icon}</span>
        <h3 className="text-sm font-bold text-white">{title}</h3>
        {badge !== undefined && badge > 0 && (
          <span className="text-xs font-bold px-1.5 py-0.5 rounded-full" style={{ background: "rgba(240,192,64,0.2)", color: "#f0c040" }}>
            {badge}
          </span>
        )}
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
  const { data, loading, error } = useQuery<Painel>(() => painelApi.aluno() as Promise<Painel>);
  // Só é montado no navegador (a página espera a hidratação), então a data
  // inicial pode vir direto daqui sem diferença com o servidor.
  const [now, setNow] = useState<Date | null>(() => new Date());

  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 60000);
    return () => clearInterval(t);
  }, []);

  const firstName = fullName.split(" ").filter((p) => !/^aluno$/i.test(p))[0] ?? fullName;

  const stats = [
    { icon: "⭐", label: "Estelares", value: data ? String(data.coins.balance) : "—", color: "#f0c040", href: "/dashboard/cosmonauta/loja" },
    { icon: "📋", label: "Expedições pendentes", value: data ? String(data.pendentes.total) : "—", color: data && data.pendentes.total > 0 ? "#fbbf24" : "#34d399", href: "/dashboard/cosmonauta/expedicoes" },
    { icon: "📊", label: "Média geral", value: data?.media != null ? data.media.toFixed(1) : "—", color: data?.media != null ? getScoreColor(data.media) : "rgba(255,255,255,0.4)", href: "/dashboard/cosmonauta/notas" },
    { icon: "✅", label: "Frequência", value: data?.frequencia ? `${Math.round(data.frequencia.percentual)}%` : "—", color: data?.frequencia ? freqColor(data.frequencia.percentual) : "rgba(255,255,255,0.4)", href: "/dashboard/cosmonauta/notas" },
  ];

  const trilhas = (data?.trilhas ?? [])
    .slice()
    .sort((a, b) => {
      // Em andamento primeiro, depois não iniciadas, concluídas por último
      const rank = (t: Painel["trilhas"][number]) =>
        t.step_count > 0 && t.completed_steps >= t.step_count ? 2 : t.completed_steps > 0 ? 0 : 1;
      return rank(a) - rank(b);
    })
    .slice(0, 4);

  return (
    <div className="p-6 space-y-6">
      {/* ── Boas-vindas ── */}
      <div className="relative rounded-2xl px-6 py-5 overflow-hidden"
        style={{ background: "linear-gradient(135deg, #1b3a8f 0%, #0a1638 100%)", border: "1px solid rgba(240,192,64,0.2)" }}>
        <div className="absolute right-6 top-1/2 -translate-y-1/2 opacity-10 pointer-events-none select-none" style={{ fontSize: "120px", lineHeight: 1 }} aria-hidden="true">
          🛸
        </div>
        <p className="text-sm" style={{ color: "rgba(240,192,64,0.7)" }}>{getGreeting()}, Cosmonauta</p>
        <h2 className="text-2xl font-bold text-white mt-0.5" style={{ fontFamily: "'Space Grotesk', sans-serif" }}>
          {firstName}!
        </h2>
        {now && (
          <p className="text-sm mt-1" style={{ color: "rgba(255,255,255,0.5)" }}>
            {now.toLocaleDateString("pt-BR", { weekday: "long", day: "numeric", month: "long", year: "numeric" })}
          </p>
        )}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mt-4">
          {stats.map((s) => (
            <Link key={s.label} href={s.href}
              className="flex items-center gap-2.5 px-3 py-2.5 rounded-xl transition-colors hover:bg-white/15"
              style={{ background: "rgba(255,255,255,0.08)" }}>
              <span className="text-xl">{s.icon}</span>
              <div className="min-w-0">
                <p className="text-lg font-bold leading-none" style={{ color: s.color, fontFamily: "'Space Grotesk', sans-serif" }}>{s.value}</p>
                <p className="text-[10px] mt-1 truncate" style={{ color: "rgba(255,255,255,0.5)" }}>{s.label}</p>
              </div>
            </Link>
          ))}
        </div>
      </div>

      {error && (
        <div className="rounded-xl px-4 py-3 text-sm" style={{ background: "rgba(248,113,113,0.1)", color: "#f87171" }}>{error}</div>
      )}
      {loading && !data && (
        <p className="text-sm" style={{ color: "rgba(255,255,255,0.4)" }}>Carregando seu painel...</p>
      )}

      {data && (
        <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
          {/* ── Coluna principal ── */}
          <div className="xl:col-span-2 space-y-6">
            {/* Expedições pendentes */}
            <section>
              <SectionTitle icon="📋" title="Expedições pendentes" badge={data.pendentes.total} href="/dashboard/cosmonauta/expedicoes" />
              {data.pendentes.items.length === 0 ? (
                <div className="rounded-2xl px-5 py-6 text-center" style={card}>
                  <p className="text-2xl mb-1">🎉</p>
                  <p className="text-sm text-white font-semibold">Tudo em dia!</p>
                  <p className="text-xs mt-0.5" style={{ color: "rgba(255,255,255,0.4)" }}>Nenhuma expedição esperando por você.</p>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {data.pendentes.items.map((a) => {
                    const p = prazo(a.available_until);
                    const color = a.subject_color ?? "#60a5fa";
                    return (
                      <Link key={a.id} href={`/dashboard/cosmonauta/expedicoes/${a.id}`}
                        className="block rounded-2xl p-4 transition-all duration-150 hover:-translate-y-0.5"
                        style={{ ...card, borderLeft: `3px solid ${color}` }}>
                        <div className="flex items-start gap-3">
                          <span className="text-xl shrink-0">{TYPE_ICON[a.activity_type] ?? "📋"}</span>
                          <div className="min-w-0 flex-1">
                            <p className="text-sm font-semibold text-white line-clamp-2">{a.title}</p>
                            <p className="text-xs mt-0.5" style={{ color }}>{a.subject_name}</p>
                            <div className="flex items-center justify-between mt-2 gap-2">
                              <span className="text-[11px]" style={{ color: p.color }}>
                                {a.status === "in_progress" ? "⏳ Em andamento · " : ""}{p.text}
                              </span>
                              <span className="text-[11px] font-bold shrink-0" style={{ color: "#f0c040" }}>
                                {a.status === "in_progress" ? "Continuar →" : "Fazer →"}
                              </span>
                            </div>
                          </div>
                        </div>
                      </Link>
                    );
                  })}
                </div>
              )}
            </section>

            {/* Trilhas */}
            <section>
              <SectionTitle icon="🧭" title="Minhas trilhas" href="/dashboard/cosmonauta/missoes" />
              {trilhas.length === 0 ? (
                <div className="rounded-2xl px-5 py-5 text-center text-xs" style={{ ...card, color: "rgba(255,255,255,0.4)" }}>
                  Nenhuma trilha publicada para sua turma ainda.
                </div>
              ) : (
                <div className="space-y-2">
                  {trilhas.map((t) => {
                    const pct = t.step_count ? Math.round((t.completed_steps / t.step_count) * 100) : 0;
                    const done = t.step_count > 0 && t.completed_steps >= t.step_count;
                    const color = t.subject_color ?? "#60a5fa";
                    return (
                      <Link key={t.id} href={t.subject_id ? `/dashboard/cosmonauta/missoes/${t.subject_id}` : "/dashboard/cosmonauta/missoes"}
                        className="flex items-center gap-3 rounded-2xl px-4 py-3 transition-colors hover:bg-white/5" style={card}>
                        <span className="text-xl shrink-0">{t.subject_icon ?? "🧭"}</span>
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center justify-between gap-2">
                            <p className="text-sm font-semibold text-white truncate">{t.title}</p>
                            <span className="text-xs font-bold shrink-0" style={{ color: done ? "#34d399" : color }}>
                              {done ? "✓ Concluída" : `${t.completed_steps}/${t.step_count} etapas`}
                            </span>
                          </div>
                          <p className="text-[11px]" style={{ color: "rgba(255,255,255,0.4)" }}>{t.subject_name ?? ""}</p>
                          <div className="w-full h-1.5 rounded-full mt-1.5" style={{ background: "rgba(255,255,255,0.08)" }}>
                            <div className="h-1.5 rounded-full transition-all duration-500" style={{ width: `${pct}%`, background: done ? "#34d399" : color }} />
                          </div>
                        </div>
                      </Link>
                    );
                  })}
                </div>
              )}
            </section>

            {/* Missões (disciplinas) */}
            <section>
              <SectionTitle icon="🚀" title="Minhas missões" href="/dashboard/cosmonauta/missoes" />
              {data.subjects.length === 0 ? (
                <div className="rounded-2xl px-5 py-5 text-center text-xs" style={{ ...card, color: "rgba(255,255,255,0.4)" }}>
                  Você ainda não está matriculado em nenhuma turma.
                </div>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  {data.subjects.map((s) => {
                    const color = s.color ?? "#60a5fa";
                    return (
                      <Link key={s.id} href={`/dashboard/cosmonauta/missoes/${s.id}`}
                        className="relative flex flex-col items-center gap-1.5 p-3 rounded-2xl transition-all duration-150 hover:-translate-y-0.5"
                        style={{ background: `${color}10`, border: `1px solid ${color}30` }}>
                        {s.pending > 0 && (
                          <span title={`${s.pending} expedição(ões) pendente(s)`}
                            className="absolute -top-1.5 -right-1.5 min-w-5 h-5 px-1 rounded-full flex items-center justify-center text-xs font-bold"
                            style={{ background: "#f0c040", color: "#0a1638" }}>
                            {s.pending}
                          </span>
                        )}
                        <span className="text-2xl">{s.icon ?? "📘"}</span>
                        <p className="text-xs font-semibold text-center text-white leading-tight">{s.name}</p>
                        {s.teacher_name && (
                          <p className="text-[10px] text-center truncate max-w-full" style={{ color: "rgba(255,255,255,0.4)" }}>{s.teacher_name}</p>
                        )}
                      </Link>
                    );
                  })}
                </div>
              )}
            </section>
          </div>

          {/* ── Coluna lateral ── */}
          <div className="space-y-6">
            {/* Estelares */}
            <section className="rounded-2xl p-5" style={{ background: "linear-gradient(135deg, rgba(240,192,64,0.12), rgba(240,192,64,0.03))", border: "1px solid rgba(240,192,64,0.25)" }}>
              <p className="text-xs font-semibold" style={{ color: "rgba(240,192,64,0.8)" }}>⭐ Seus Estelares</p>
              <p className="text-4xl font-bold mt-1" style={{ color: "#f0c040", fontFamily: "'Space Grotesk', sans-serif" }}>
                {data.coins.balance}
              </p>
              <p className="text-xs mt-1" style={{ color: "rgba(255,255,255,0.45)" }}>
                {data.coins.total_earned} ganhos no total
              </p>
              <Link href="/dashboard/cosmonauta/loja"
                className="inline-block mt-3 text-xs font-bold px-3 py-2 rounded-xl"
                style={{ background: "#f0c040", color: "#0a1638" }}>
                🛍️ Ir à Loja Galáctica
              </Link>
            </section>

            {/* Frequência */}
            {data.frequencia && (
              <section className="rounded-2xl p-5" style={card}>
                <p className="text-xs font-semibold" style={{ color: "rgba(255,255,255,0.5)" }}>✅ Frequência</p>
                <div className="flex items-end gap-2 mt-1">
                  <p className="text-3xl font-bold" style={{ color: freqColor(data.frequencia.percentual), fontFamily: "'Space Grotesk', sans-serif" }}>
                    {Math.round(data.frequencia.percentual)}%
                  </p>
                  <p className="text-xs mb-1.5" style={{ color: "rgba(255,255,255,0.45)" }}>
                    {data.frequencia.faltas} falta{data.frequencia.faltas !== 1 ? "s" : ""} em {data.frequencia.total} aula{data.frequencia.total !== 1 ? "s" : ""}
                  </p>
                </div>
              </section>
            )}

            <UpcomingEvents />

            {/* Comunicados */}
            <section>
              <SectionTitle icon="📢" title="Comunicados" href="/dashboard/cosmonauta/comunicados" linkLabel="Ver todos →" />
              {data.comunicados.length === 0 ? (
                <div className="rounded-2xl px-5 py-5 text-center text-xs" style={{ ...card, color: "rgba(255,255,255,0.4)" }}>
                  Nenhum comunicado no momento.
                </div>
              ) : (
                <div className="space-y-2">
                  {data.comunicados.map((c) => {
                    const pr = PRIORITY[c.priority] ?? PRIORITY.normal;
                    return (
                      <Link key={c.id} href="/dashboard/cosmonauta/comunicados"
                        className="block px-4 py-3 rounded-xl transition-colors hover:bg-white/5" style={card}>
                        <div className="flex items-center gap-2 mb-0.5">
                          <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-full" style={{ background: `${pr.color}22`, color: pr.color }}>
                            {pr.label}
                          </span>
                          <p className="text-xs font-semibold text-white truncate">{c.title}</p>
                        </div>
                        <p className="text-xs line-clamp-2" style={{ color: "rgba(255,255,255,0.5)" }}>{c.content}</p>
                        <p className="text-[10px] mt-1" style={{ color: "rgba(255,255,255,0.3)" }}>
                          {c.creator_name} · {new Date(c.published_at).toLocaleDateString("pt-BR", { day: "2-digit", month: "short" })}
                          {c.class_name ? ` · ${c.class_name}` : ""}
                        </p>
                      </Link>
                    );
                  })}
                </div>
              )}
            </section>
          </div>
        </div>
      )}
    </div>
  );
}
