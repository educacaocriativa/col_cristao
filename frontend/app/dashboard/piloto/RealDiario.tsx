"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { diarioApi } from "../../_lib/api";
import { useQuery } from "../../_lib/useQuery";
import { useStoredUser } from "../../_lib/useStoredUser";

interface Entry {
  id: string; date: string; content: string;
  objectives: string | null; methodology: string | null; resources: string | null;
  class_id: string; class_name: string; subject_name: string; subject_color: string | null;
  teacher_id?: string; teacher_name?: string; can_edit?: boolean;
}

/** Diário de Bordo geral: todas as entradas do professor, de todas as turmas. */
export default function RealDiario() {
  const { user } = useStoredUser();
  const [classFilter, setClassFilter] = useState("all");
  const { data, loading, error } = useQuery<Entry[]>(() => diarioApi.list() as Promise<Entry[]>, []);
  const entries = useMemo(() => data ?? [], [data]);

  const classes = useMemo(() => {
    const map = new Map<string, { id: string; name: string; count: number }>();
    entries.forEach((e) => {
      const cur = map.get(e.class_id);
      if (cur) cur.count++;
      else map.set(e.class_id, { id: e.class_id, name: e.class_name, count: 1 });
    });
    return [...map.values()].sort((a, b) => a.name.localeCompare(b.name));
  }, [entries]);

  const filtered = classFilter === "all" ? entries : entries.filter((e) => e.class_id === classFilter);

  const chip = (active: boolean) => ({
    background: active ? "rgba(240,192,64,0.2)" : "rgba(255,255,255,0.05)",
    color: active ? "#f0c040" : "rgba(255,255,255,0.45)",
    border: `1px solid ${active ? "rgba(240,192,64,0.4)" : "rgba(255,255,255,0.08)"}`,
  });

  return (
    <div className="p-6 space-y-5">
      <div>
        <h1 className="text-2xl font-bold text-white" style={{ fontFamily: "'Space Grotesk',sans-serif" }}>Diário de Bordo</h1>
        <p className="text-sm mt-0.5" style={{ color: "rgba(255,255,255,0.4)" }}>
          As entradas das suas disciplinas, de todas as turmas. Para criar uma nova, abra o Diário da turma.
        </p>
      </div>

      {loading && (
        <div className="text-center py-12">
          <div className="w-8 h-8 border-2 border-t-transparent rounded-full animate-spin mx-auto"
            style={{ borderColor: "#f0c040", borderTopColor: "transparent" }} />
        </div>
      )}
      {error && <p className="text-sm text-center" style={{ color: "#f87171" }}>{error}</p>}

      {!loading && !error && entries.length === 0 && (
        <div className="flex flex-col items-center gap-3 py-16 text-center">
          <span className="text-5xl">📔</span>
          <p className="text-base font-bold text-white">Nenhuma entrada ainda</p>
          <p className="text-sm" style={{ color: "rgba(255,255,255,0.4)" }}>
            Abra <Link href="/dashboard/piloto/turmas" style={{ color: "#f0c040" }}>Meus Módulos</Link>, escolha a turma e clique em 📔 Diário.
          </p>
        </div>
      )}

      {!loading && entries.length > 0 && (
        <>
          <div className="flex gap-2 flex-wrap">
            <button onClick={() => setClassFilter("all")} className="px-4 py-2 rounded-xl text-xs font-bold" style={chip(classFilter === "all")}>
              Todas ({entries.length})
            </button>
            {classes.map((c) => (
              <button key={c.id} onClick={() => setClassFilter(c.id)} className="px-4 py-2 rounded-xl text-xs font-bold" style={chip(classFilter === c.id)}>
                {c.name} ({c.count})
              </button>
            ))}
          </div>

          <div className="space-y-3">
            {filtered.map((e) => {
              const color = e.subject_color || "#a78bfa";
              return (
                <div key={e.id} className="rounded-2xl px-5 py-4"
                  style={{ background: `${color}0d`, border: `1px solid ${color}35` }}>
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-xs font-bold" style={{ color }}>
                        {new Date(e.date + "T12:00:00").toLocaleDateString("pt-BR", { weekday: "short", day: "2-digit", month: "short", year: "numeric" })}
                      </p>
                      <p className="text-xs mt-0.5" style={{ color: "rgba(255,255,255,0.4)" }}>{e.subject_name} · {e.class_name}{e.teacher_name ? ` · por ${e.teacher_name}` : ""}</p>
                    </div>
                    {!(e.can_edit === false && e.teacher_id === user?.id) && <Link href={`/dashboard/piloto/turmas/${e.class_id}/diario`} className="text-xs font-semibold shrink-0" style={{ color: "#f0c040" }}>
                      Abrir diário da turma →
                    </Link>}
                  </div>
                  <p className="text-sm text-white mt-2 whitespace-pre-line">{e.content}</p>
                  {(e.objectives || e.methodology || e.resources) && (
                    <div className="flex gap-2 flex-wrap mt-2">
                      {e.objectives && <span className="text-xs px-2 py-0.5 rounded-full" style={{ background: "rgba(96,165,250,0.12)", color: "#60a5fa" }}>🎯 {e.objectives}</span>}
                      {e.methodology && <span className="text-xs px-2 py-0.5 rounded-full" style={{ background: "rgba(52,211,153,0.12)", color: "#34d399" }}>🧭 {e.methodology}</span>}
                      {e.resources && <span className="text-xs px-2 py-0.5 rounded-full" style={{ background: "rgba(240,192,64,0.12)", color: "#f0c040" }}>📦 {e.resources}</span>}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}
