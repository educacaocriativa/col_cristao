"use client";

import Link from "next/link";
import { painelApi } from "../../_lib/api";
import { useQuery } from "../../_lib/useQuery";
import UpcomingEvents from "../_components/UpcomingEvents";

interface PainelSubject { subject_id: string; name: string; color: string | null; icon: string | null; chamada_hoje: boolean }
interface PainelTurma { class_id: string; full_name: string; student_count: number; subjects: PainelSubject[] }
interface PainelDiario { id: string; date: string; content: string; class_id: string; class_name: string; subject_name: string; subject_color: string | null }
interface PainelExpedicao {
  id: string; title: string; published: boolean; class_name: string | null; subject_name: string; subject_color: string | null;
  student_count: number; delivered: number; last_delivery: string | null;
}
interface Painel { today: string; turmas: PainelTurma[]; diario: PainelDiario[]; expedicoes: PainelExpedicao[] }

const card = { background: "rgba(255,255,255,0.03)", border: "1px solid rgba(255,255,255,0.08)" };
const BASE = "/dashboard/piloto";

function fmtDate(d: string, opts: Intl.DateTimeFormatOptions) {
  return new Date(d + "T12:00:00").toLocaleDateString("pt-BR", opts);
}

/** "Prof Ana" / "Prof. Ana Souza" → "Ana" (evita "Prof. Prof"). */
function displayName(name: string) {
  const parts = name.trim().split(/\s+/).filter((p) => !/^prof(a|essora?)?\.?$/i.test(p));
  return parts[0] || name;
}

export default function RealHome({ fullName }: { fullName: string }) {
  const firstName = displayName(fullName);
  const { data, loading, error } = useQuery<Painel>(() => painelApi.professor() as Promise<Painel>, []);

  if (loading) {
    return (
      <div className="flex items-center justify-center p-16">
        <div className="w-8 h-8 border-2 border-t-transparent rounded-full animate-spin"
          style={{ borderColor: "#f0c040", borderTopColor: "transparent" }} />
      </div>
    );
  }
  if (error || !data) {
    return <p className="p-6 text-sm" style={{ color: "#f87171" }}>{error || "Erro ao carregar o painel."}</p>;
  }

  const { turmas, diario, expedicoes, today } = data;
  const totalAlunos = turmas.reduce((s, t) => s + t.student_count, 0);
  const pares = turmas.flatMap((t) => t.subjects.map((s) => ({ turma: t, subject: s })));
  const chamadasFeitas = pares.filter((p) => p.subject.chamada_hoje).length;
  const rawHoje = today ? fmtDate(today, { weekday: "long", day: "2-digit", month: "long" }) : "";
  const hojeLabel = rawHoje.charAt(0).toUpperCase() + rawHoje.slice(1);

  return (
    <div className="p-6 space-y-6">
      {/* Boas-vindas */}
      <div className="relative rounded-2xl px-6 py-5 overflow-hidden"
        style={{ background: "linear-gradient(135deg, #1b3a8f 0%, #0a1638 100%)", border: "1px solid rgba(240,192,64,0.2)" }}>
        <div className="absolute right-6 top-1/2 -translate-y-1/2 opacity-10 text-9xl pointer-events-none select-none" aria-hidden>👨‍🚀</div>
        <p className="text-sm" style={{ color: "rgba(240,192,64,0.7)" }}>Bem-vindo ao cockpit, Piloto</p>
        <h2 className="text-2xl font-bold text-white mt-0.5" style={{ fontFamily: "'Space Grotesk', sans-serif" }}>
          Prof. {firstName}
        </h2>
        <p className="text-sm mt-1" style={{ color: "rgba(255,255,255,0.5)" }}>{hojeLabel}</p>
      </div>

      <UpcomingEvents wide />

      {turmas.length === 0 ? (
        <div className="flex flex-col items-center gap-3 py-16 text-center rounded-2xl" style={card}>
          <span className="text-5xl">🛰️</span>
          <p className="text-base font-bold text-white">Nenhuma turma vinculada ainda</p>
          <p className="text-sm" style={{ color: "rgba(255,255,255,0.45)" }}>
            Quando a coordenação vincular você a uma turma e disciplina, ela aparecerá aqui.
          </p>
        </div>
      ) : (
        <>
          {/* Números */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {[
              { icon: "🚀", label: "Turmas", value: String(turmas.length), color: "#60a5fa" },
              { icon: "👨‍🚀", label: "Alunos", value: String(totalAlunos), color: "#34d399" },
              { icon: "📋", label: "Chamadas hoje", value: `${chamadasFeitas}/${pares.length}`, color: chamadasFeitas === pares.length ? "#34d399" : "#f0c040" },
              { icon: "📔", label: "Entradas recentes", value: String(diario.length), color: "#a78bfa" },
            ].map((s) => (
              <div key={s.label} className="flex items-center gap-3 px-4 py-3 rounded-xl" style={card}>
                <span className="text-2xl">{s.icon}</span>
                <div>
                  <p className="text-xl font-bold" style={{ color: s.color, fontFamily: "'Space Grotesk',sans-serif" }}>{s.value}</p>
                  <p className="text-xs" style={{ color: "rgba(255,255,255,0.4)" }}>{s.label}</p>
                </div>
              </div>
            ))}
          </div>

          {/* Turmas + chamada de hoje */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-white">Suas turmas — chamada de hoje</h3>
              <Link href={`${BASE}/turmas`} className="text-xs" style={{ color: "#f0c040" }}>Ver todas →</Link>
            </div>
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
              {turmas.map((t) => (
                <div key={t.class_id} className="rounded-2xl p-4 space-y-3" style={card}>
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-white truncate">{t.full_name}</p>
                      <p className="text-xs" style={{ color: "rgba(255,255,255,0.4)" }}>{t.student_count} alunos</p>
                    </div>
                    <div className="flex gap-1.5 shrink-0">
                      {[
                        { href: `${BASE}/turmas/${t.class_id}/notas`, label: "⭐ Notas" },
                        { href: `${BASE}/turmas/${t.class_id}/diario`, label: "📔 Diário" },
                      ].map((l) => (
                        <Link key={l.href} href={l.href} className="px-2.5 py-1.5 rounded-lg text-xs font-semibold"
                          style={{ background: "rgba(255,255,255,0.06)", color: "rgba(255,255,255,0.75)" }}>
                          {l.label}
                        </Link>
                      ))}
                    </div>
                  </div>
                  <div className="space-y-1.5">
                    {t.subjects.map((s) => (
                      <div key={s.subject_id} className="flex items-center gap-2 px-3 py-2 rounded-xl"
                        style={{ background: "rgba(255,255,255,0.03)" }}>
                        <span>{s.icon || "📚"}</span>
                        <span className="text-xs font-semibold flex-1" style={{ color: s.color || "#fff" }}>{s.name}</span>
                        {s.chamada_hoje ? (
                          <span className="text-xs px-2 py-0.5 rounded-full" style={{ background: "rgba(52,211,153,0.12)", color: "#34d399" }}>
                            ✓ Chamada feita
                          </span>
                        ) : (
                          <Link href={`${BASE}/turmas/${t.class_id}/chamada`}
                            className="text-xs px-2.5 py-1 rounded-lg font-bold"
                            style={{ background: "rgba(240,192,64,0.15)", color: "#f0c040" }}>
                            📋 Fazer chamada
                          </Link>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Diário recente */}
            <div className="rounded-2xl p-4 space-y-3" style={card}>
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-white">📔 Últimas entradas do diário</h3>
                <Link href={`${BASE}/diario`} className="text-xs" style={{ color: "#f0c040" }}>Ver todas →</Link>
              </div>
              {diario.length === 0 ? (
                <p className="text-xs py-4 text-center" style={{ color: "rgba(255,255,255,0.4)" }}>
                  Nenhuma entrada ainda. Registre suas aulas pelo Diário de cada turma.
                </p>
              ) : diario.map((d) => (
                <Link key={d.id} href={`${BASE}/turmas/${d.class_id}/diario`}
                  className="block px-3 py-2.5 rounded-xl" style={{ background: "rgba(255,255,255,0.03)" }}>
                  <p className="text-xs font-semibold" style={{ color: d.subject_color || "#a78bfa" }}>
                    {fmtDate(d.date, { day: "2-digit", month: "short" })} · {d.subject_name} · {d.class_name}
                  </p>
                  <p className="text-sm text-white line-clamp-1 mt-0.5">{d.content}</p>
                </Link>
              ))}
            </div>

            {/* Expedições */}
            <div className="rounded-2xl p-4 space-y-3" style={card}>
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-white">📋 Expedições</h3>
                <Link href={`${BASE}/atividades`} className="text-xs" style={{ color: "#f0c040" }}>Ver todas →</Link>
              </div>
              {expedicoes.length === 0 ? (
                <p className="text-xs py-4 text-center" style={{ color: "rgba(255,255,255,0.4)" }}>
                  Nenhuma expedição criada ainda.
                </p>
              ) : expedicoes.map((e) => (
                <div key={e.id} className="flex items-center gap-3 px-3 py-2.5 rounded-xl" style={{ background: "rgba(255,255,255,0.03)" }}>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm text-white truncate">{e.title}</p>
                    <p className="text-xs" style={{ color: e.subject_color || "rgba(255,255,255,0.4)" }}>
                      {e.subject_name}{e.class_name ? ` · ${e.class_name}` : ""}{!e.published ? " · rascunho" : ""}
                    </p>
                  </div>
                  <span className="text-xs font-bold shrink-0" style={{ color: e.delivered > 0 ? "#34d399" : "rgba(255,255,255,0.35)" }}>
                    {e.delivered}/{e.student_count} entregas
                  </span>
                </div>
              ))}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
