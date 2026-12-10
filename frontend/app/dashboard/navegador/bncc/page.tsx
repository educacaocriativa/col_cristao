"use client";

import { useMemo, useState } from "react";
import { relatoriosApi } from "../../../_lib/api";
import { useQuery } from "../../../_lib/useQuery";

interface Skill {
  id: string;
  code: string;
  description: string;
  subject_area: string | null;
  grade_level: string | null;
  question_count: number;
  activity_count: number;
  classes: string;
  coverage: "alta" | "media" | "baixa";
}

const COVERAGE: Record<Skill["coverage"], { label: string; color: string; bg: string; pct: number }> = {
  alta:  { label: "Bem trabalhada",  color: "#34d399", bg: "rgba(52,211,153,0.12)",  pct: 100 },
  media: { label: "Pouco trabalhada", color: "#fbbf24", bg: "rgba(251,191,36,0.12)", pct: 50 },
  baixa: { label: "Não trabalhada",  color: "#f87171", bg: "rgba(248,113,113,0.12)", pct: 0 },
};

const selectStyle = { background: "rgba(255,255,255,0.06)", border: "1px solid rgba(255,255,255,0.1)" };

export default function BNCCPage() {
  const [area, setArea] = useState("");
  const [grade, setGrade] = useState("");
  const [status, setStatus] = useState<"" | Skill["coverage"]>("");
  const [search, setSearch] = useState("");

  const { data, loading, error } = useQuery<Skill[]>(() => relatoriosApi.bncc() as Promise<Skill[]>, []);
  const skills = useMemo(() => (Array.isArray(data) ? data : []), [data]);

  const areas = useMemo(() => [...new Set(skills.map((s) => s.subject_area).filter((v): v is string => !!v))].sort(), [skills]);
  const grades = useMemo(() => [...new Set(skills.map((s) => s.grade_level).filter((v): v is string => !!v))]
    .sort((a, b) => a.localeCompare(b, "pt-BR", { numeric: true })), [skills]);

  // Os números do topo seguem área e ano escolhidos (não o status/busca)
  const scoped = useMemo(() => skills.filter((s) =>
    (!area || s.subject_area === area) && (!grade || s.grade_level === grade)), [skills, area, grade]);
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return scoped.filter((s) =>
      (!status || s.coverage === status) &&
      (!q || s.code.toLowerCase().includes(q) || s.description.toLowerCase().includes(q)));
  }, [scoped, status, search]);

  const worked = scoped.filter((s) => s.question_count > 0).length;
  const pct = scoped.length ? Math.round((worked / scoped.length) * 100) : 0;
  const notWorked = scoped.length - worked;

  return (
    <div className="p-6 space-y-5">
      <div>
        <h1 className="text-2xl font-bold text-white" style={{ fontFamily: "'Space Grotesk',sans-serif" }}>BNCC e Habilidades</h1>
        <p className="text-sm mt-0.5" style={{ color: "rgba(255,255,255,0.4)" }}>
          Quais habilidades já foram trabalhadas nas expedições da unidade
        </p>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        {[
          { icon: "🎯", label: "Habilidades", value: scoped.length, color: "#60a5fa" },
          { icon: "✅", label: "Trabalhadas", value: worked, color: "#34d399" },
          { icon: "📊", label: "Cobertura", value: `${pct}%`, color: pct >= 70 ? "#34d399" : pct >= 40 ? "#fbbf24" : "#f87171" },
          { icon: "⚠️", label: "Não trabalhadas", value: notWorked, color: notWorked > 0 ? "#f87171" : "#34d399" },
        ].map((s) => (
          <div key={s.label} className="flex flex-col items-center py-3 rounded-xl"
            style={{ background: "rgba(255,255,255,0.04)", border: "1px solid rgba(255,255,255,0.07)" }}>
            <span className="text-xl mb-1">{s.icon}</span>
            <p className="text-xl font-bold" style={{ color: s.color, fontFamily: "'Space Grotesk',sans-serif" }}>{loading ? "…" : s.value}</p>
            <p className="text-xs mt-0.5" style={{ color: "rgba(255,255,255,0.35)" }}>{s.label}</p>
          </div>
        ))}
      </div>

      <div className="flex flex-wrap gap-2">
        <div className="relative flex-1 min-w-48">
          <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm" style={{ color: "rgba(255,255,255,0.3)" }}>🔍</span>
          <input type="text" placeholder="Buscar habilidade ou código..." value={search} onChange={(e) => setSearch(e.target.value)}
            className="w-full pl-9 pr-4 py-2.5 rounded-xl text-sm text-white placeholder-white/30 outline-none" style={selectStyle} />
        </div>
        <select value={area} onChange={(e) => setArea(e.target.value)} className="px-3 py-2.5 rounded-xl text-sm text-white outline-none" style={selectStyle}>
          <option value="" style={{ background: "#0a1638" }}>Todas as áreas</option>
          {areas.map((a) => <option key={a} value={a} style={{ background: "#0a1638" }}>{a}</option>)}
        </select>
        <select value={grade} onChange={(e) => setGrade(e.target.value)} className="px-3 py-2.5 rounded-xl text-sm text-white outline-none" style={selectStyle}>
          <option value="" style={{ background: "#0a1638" }}>Todos os anos</option>
          {grades.map((g) => <option key={g} value={g} style={{ background: "#0a1638" }}>{g}</option>)}
        </select>
        <select value={status} onChange={(e) => setStatus(e.target.value as typeof status)} className="px-3 py-2.5 rounded-xl text-sm text-white outline-none" style={selectStyle}>
          <option value="" style={{ background: "#0a1638" }}>Qualquer cobertura</option>
          {(Object.keys(COVERAGE) as Skill["coverage"][]).map((k) => <option key={k} value={k} style={{ background: "#0a1638" }}>{COVERAGE[k].label}</option>)}
        </select>
      </div>

      {loading && (
        <div className="text-center py-10">
          <div className="w-8 h-8 border-2 border-t-transparent rounded-full animate-spin mx-auto" style={{ borderColor: "#34d399", borderTopColor: "transparent" }} />
        </div>
      )}
      {error && <p className="text-sm text-center py-6" style={{ color: "#f87171" }}>{error}</p>}

      {!loading && !error && (
        filtered.length === 0 ? (
          <div className="text-center py-12 rounded-2xl" style={{ background: "rgba(255,255,255,0.03)", border: "1px solid rgba(255,255,255,0.07)" }}>
            <p className="text-3xl mb-2">🎯</p>
            <p className="text-sm text-white font-semibold">
              {skills.length === 0 ? "Nenhuma habilidade BNCC cadastrada ainda." : "Nenhuma habilidade com esses filtros."}
            </p>
            {skills.length === 0 && (
              <p className="text-xs mt-1" style={{ color: "rgba(255,255,255,0.4)" }}>O cadastro de habilidades é feito pelo Admin geral.</p>
            )}
          </div>
        ) : (
          <div className="space-y-2">
            {filtered.map((s) => {
              const cov = COVERAGE[s.coverage];
              return (
                <div key={s.id} className="px-4 py-4 rounded-2xl" style={{ background: "rgba(255,255,255,0.03)", border: "1px solid rgba(255,255,255,0.07)" }}>
                  <div className="flex items-start gap-3">
                    <span className="text-xs font-mono font-bold px-2.5 py-1 rounded-lg shrink-0" style={{ background: cov.bg, color: cov.color }}>{s.code}</span>
                    <div className="flex-1 min-w-0">
                      <p className="text-sm text-white">{s.description}</p>
                      <p className="text-xs mt-0.5" style={{ color: "rgba(255,255,255,0.4)" }}>
                        {[s.subject_area, s.grade_level].filter(Boolean).join(" · ")}
                        {s.question_count > 0
                          ? ` · ${s.question_count} questã${s.question_count === 1 ? "o" : "es"} em ${s.activity_count} expediç${s.activity_count === 1 ? "ão" : "ões"}`
                          : ""}
                      </p>
                      {s.classes && <p className="text-xs mt-0.5" style={{ color: "rgba(255,255,255,0.3)" }}>Turmas: {s.classes}</p>}
                    </div>
                    <span className="text-xs font-bold px-2.5 py-1 rounded-full shrink-0" style={{ background: cov.bg, color: cov.color }}>{cov.label}</span>
                  </div>
                  <div className="h-1.5 rounded-full mt-3" style={{ background: "rgba(255,255,255,0.07)" }}>
                    <div className="h-1.5 rounded-full" style={{ width: `${Math.max(cov.pct, s.question_count > 0 ? 34 : 0)}%`, background: cov.color }} />
                  </div>
                </div>
              );
            })}
          </div>
        )
      )}

      <p className="text-xs" style={{ color: "rgba(255,255,255,0.3)" }}>
        Como é calculado: cada questão de expedição ligada a uma habilidade (campo &quot;Habilidade BNCC&quot; na criação da questão) conta.
        3 ou mais questões = bem trabalhada; 1 ou 2 = pouco trabalhada.
      </p>
    </div>
  );
}
