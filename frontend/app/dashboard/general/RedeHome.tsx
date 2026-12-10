"use client";

import Link from "next/link";
import { painelApi } from "../../_lib/api";
import { useQuery } from "../../_lib/useQuery";
import { getGreeting, getScoreColor } from "../_lib/dashboardUtils";
import { fmt1, lastAccessLabel, networkAverage, schoolIssues, type PainelRede } from "./redeData";

const BASE = "/dashboard/general";
const card = { background: "rgba(255,255,255,0.03)", border: "1px solid rgba(255,255,255,0.07)" };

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

export default function RedeHome({ fullName }: { fullName: string }) {
  const { data, loading, error } = useQuery<PainelRede>(() => painelApi.rede() as Promise<PainelRede>);

  const firstName = fullName.split(" ")[0] || fullName;
  const schools = data?.schools ?? [];
  const sum = (k: "alunos" | "professores" | "turmas" | "abaixo_media" | "frequencia_baixa") => schools.reduce((s, x) => s + (x[k] ?? 0), 0);
  const media = networkAverage(schools, "media");
  const freq = networkAverage(schools, "frequencia");
  const withIssues = schools.map((s) => ({ s, issues: schoolIssues(s) })).filter((x) => x.issues.length > 0);
  const today = data ? new Date(data.today + "T12:00:00") : null;

  const kpis = data ? [
    { icon: "🏛", label: "Unidades", value: String(schools.length), color: "#f0c040", href: `${BASE}/unidades` },
    { icon: "👨‍🚀", label: "Alunos", value: String(sum("alunos")), color: "#60a5fa", href: `${BASE}/relatorios` },
    { icon: "👨‍🏫", label: "Professores", value: String(sum("professores")), color: "#a78bfa", href: `${BASE}/usuarios` },
    { icon: "🚀", label: "Turmas", value: String(sum("turmas")), color: "#34d399", href: `${BASE}/relatorios` },
    { icon: "📊", label: "Média da rede", value: fmt1(media), color: media != null ? getScoreColor(media) : "rgba(255,255,255,0.4)", href: `${BASE}/relatorios` },
  ] : [];

  return (
    <div className="p-6 space-y-6">
      <div className="relative rounded-2xl px-6 py-5 overflow-hidden"
        style={{ background: "linear-gradient(135deg,#1b3a8f,#0a1638)", border: "1px solid rgba(240,192,64,0.2)" }}>
        <div className="absolute right-6 top-1/2 -translate-y-1/2 opacity-10 text-9xl pointer-events-none select-none" aria-hidden="true">🌌</div>
        <p className="text-sm" style={{ color: "rgba(240,192,64,0.7)" }}>{getGreeting()}, {firstName} · Admin geral</p>
        <h2 className="text-2xl font-bold text-white mt-0.5" style={{ fontFamily: "'Space Grotesk',sans-serif" }}>Comando Central</h2>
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
      {loading && !data && <p className="text-sm" style={{ color: "rgba(255,255,255,0.4)" }}>Carregando a rede...</p>}

      {data && schools.length === 0 && (
        <div className="rounded-2xl px-6 py-10 text-center" style={card}>
          <p className="text-4xl mb-2">🏛</p>
          <p className="text-white font-semibold">Nenhuma unidade cadastrada ainda.</p>
          <Link href={`${BASE}/unidades`} className="inline-block mt-3 px-4 py-2 rounded-xl text-sm font-bold"
            style={{ background: "linear-gradient(135deg,#f0c040,#eab308)", color: "#0a1638" }}>+ Cadastrar unidade</Link>
        </div>
      )}

      {data && schools.length > 0 && (
        <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
          <div className="xl:col-span-2 space-y-6">
            <section>
              <SectionTitle icon="🏛" title="Unidades" href={`${BASE}/relatorios`} linkLabel="Comparativo →" />
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {schools.map((s) => {
                  const chPct = s.chamadas_hoje ? Math.round((s.chamadas_feitas / s.chamadas_hoje) * 100) : null;
                  return (
                    <Link key={s.id} href={`${BASE}/unidades`} className="block rounded-2xl p-4 transition-colors hover:bg-white/5" style={card}>
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-sm font-bold text-white truncate">{s.name}</p>
                          <p className="text-[11px]" style={{ color: "rgba(255,255,255,0.4)" }}>
                            {s.city}/{s.state} · {lastAccessLabel(s.ultimo_acesso)}{!s.active ? " · inativa" : ""}
                          </p>
                        </div>
                        <div className="text-right shrink-0">
                          <p className="text-lg font-bold leading-none" style={{ color: s.media != null ? getScoreColor(s.media) : "rgba(255,255,255,0.25)" }}>{fmt1(s.media)}</p>
                          <p className="text-[10px]" style={{ color: "rgba(255,255,255,0.3)" }}>média</p>
                        </div>
                      </div>
                      <p className="text-xs mt-2" style={{ color: "rgba(255,255,255,0.6)" }}>
                        {s.alunos} alunos · {s.professores} prof. · {s.turmas} turmas
                      </p>
                      <div className="flex flex-wrap gap-1.5 mt-2">
                        {s.abaixo_media > 0 && <span className="text-[10px] px-2 py-0.5 rounded-full" style={{ background: "rgba(248,113,113,0.12)", color: "#f87171" }}>{s.abaixo_media} com média &lt; 70</span>}
                        {s.frequencia_baixa > 0 && <span className="text-[10px] px-2 py-0.5 rounded-full" style={{ background: "rgba(251,191,36,0.12)", color: "#fbbf24" }}>{s.frequencia_baixa} com frequência &lt; 75%</span>}
                        {chPct !== null && (
                          <span className="text-[10px] px-2 py-0.5 rounded-full" style={{ background: "rgba(96,165,250,0.12)", color: "#60a5fa" }}>
                            chamadas hoje {s.chamadas_feitas}/{s.chamadas_hoje}
                          </span>
                        )}
                      </div>
                    </Link>
                  );
                })}
              </div>
            </section>
          </div>

          <div className="space-y-6">
            <section>
              <SectionTitle icon="🧩" title="Pendências das unidades" />
              {withIssues.length === 0 ? (
                <div className="rounded-2xl px-5 py-5 text-center" style={card}>
                  <p className="text-sm font-semibold" style={{ color: "#34d399" }}>✓ Nenhuma pendência de cadastro</p>
                </div>
              ) : (
                <div className="space-y-2">
                  {withIssues.map(({ s, issues }) => (
                    <div key={s.id} className="px-4 py-3 rounded-xl" style={{ background: "rgba(251,191,36,0.06)", border: "1px solid rgba(251,191,36,0.2)" }}>
                      <p className="text-sm font-semibold text-white truncate">{s.name}</p>
                      <p className="text-xs mt-0.5" style={{ color: "#fbbf24" }}>⚠ {issues.join(" · ")}</p>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section>
              <SectionTitle icon="📈" title="Rede em números" />
              <div className="grid grid-cols-2 gap-2">
                {[
                  { label: "Frequência média", value: freq == null ? "—" : `${fmt1(freq)}%`, href: `${BASE}/relatorios` },
                  { label: "Alunos em atenção", value: String(sum("abaixo_media")), href: `${BASE}/relatorios` },
                  { label: "Livros", value: String(data.conteudo.livros), href: `${BASE}/livros` },
                  { label: "Provas", value: String(data.conteudo.provas), href: `${BASE}/provas` },
                  { label: "Habilidades BNCC", value: String(data.conteudo.habilidades_bncc), href: `${BASE}/bncc` },
                  { label: "Unidades excluídas", value: String(data.conteudo.unidades_excluidas), href: `${BASE}/unidades-excluidas` },
                ].map((x) => (
                  <Link key={x.label} href={x.href} className="rounded-xl px-3 py-3 transition-colors hover:bg-white/5" style={card}>
                    <p className="text-lg font-bold text-white" style={{ fontFamily: "'Space Grotesk',sans-serif" }}>{x.value}</p>
                    <p className="text-[11px]" style={{ color: "rgba(255,255,255,0.45)" }}>{x.label}</p>
                  </Link>
                ))}
              </div>
            </section>

            <section>
              <SectionTitle icon="⚡" title="Atalhos" />
              <div className="grid grid-cols-2 gap-2">
                {[
                  { icon: "🏛", label: "Nova unidade", href: `${BASE}/unidades` },
                  { icon: "👥", label: "Novo usuário", href: `${BASE}/usuarios` },
                  { icon: "📚", label: "Livros", href: `${BASE}/livros` },
                  { icon: "📄", label: "Provas", href: `${BASE}/provas` },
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
