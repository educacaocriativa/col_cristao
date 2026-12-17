"use client";

import { useMemo, useState } from "react";
import { materiaisApi } from "../../../_lib/api";
import { useQuery } from "../../../_lib/useQuery";
import MaterialViewer, { formatSize, type MaterialItem } from "../../_components/MaterialViewer";

type TypeFilter = "todos" | "video" | "pdf";

export default function BibliotecaAlunoPage() {
  const [subjectId, setSubjectId] = useState<string>("todas");
  const [bimester, setBimester]   = useState<string>("todos");
  const [type, setType]           = useState<TypeFilter>("todos");
  const [viewing, setViewing]     = useState<MaterialItem | null>(null);

  const { data, loading, error } = useQuery<MaterialItem[]>(
    () => materiaisApi.list() as Promise<MaterialItem[]>,
    []
  );
  const materials = useMemo(() => data ?? [], [data]);

  const subjects = useMemo(() => {
    const map = new Map<string, { id: string; name: string; color: string; icon: string; count: number }>();
    materials.forEach((m) => {
      const cur = map.get(m.subject_id);
      if (cur) cur.count++;
      else map.set(m.subject_id, { id: m.subject_id, name: m.subject_name, color: m.subject_color || "#f0c040", icon: m.subject_icon || "📚", count: 1 });
    });
    return [...map.values()].sort((a, b) => a.name.localeCompare(b.name));
  }, [materials]);

  const filtered = materials.filter((m) =>
    (subjectId === "todas" || m.subject_id === subjectId) &&
    (bimester === "todos" || String(m.bimester ?? "") === bimester) &&
    (type === "todos" || (type === "video" ? m.material_type === "video" : m.material_type !== "video"))
  );

  const chip = (active: boolean, color = "#f0c040") => ({
    background: active ? `${color}20` : "rgba(255,255,255,0.05)",
    color: active ? color : "rgba(255,255,255,0.5)",
    border: `1px solid ${active ? color + "55" : "rgba(255,255,255,0.08)"}`,
  });

  return (
    <div className="p-6 space-y-5">
      <div>
        <h1 className="text-2xl font-bold text-white" style={{ fontFamily: "'Space Grotesk',sans-serif" }}>
          Biblioteca
        </h1>
        <p className="text-sm mt-0.5" style={{ color: "rgba(255,255,255,0.4)" }}>
          Videoaulas e PDFs que seus professores publicaram
        </p>
      </div>

      {loading && (
        <div className="text-center py-12">
          <div className="w-8 h-8 border-2 border-t-transparent rounded-full animate-spin mx-auto"
            style={{ borderColor: "#f0c040", borderTopColor: "transparent" }} />
        </div>
      )}
      {error && <p className="text-center text-sm" style={{ color: "#f87171" }}>{error}</p>}

      {!loading && !error && materials.length === 0 && (
        <div className="flex flex-col items-center gap-3 py-20 text-center">
          <span className="text-6xl">📭</span>
          <p className="text-lg font-bold text-white">Nenhum material ainda</p>
          <p className="text-sm" style={{ color: "rgba(255,255,255,0.4)" }}>
            Quando seus professores publicarem videoaulas ou PDFs, eles aparecerão aqui.
          </p>
        </div>
      )}

      {!loading && materials.length > 0 && (
        <>
          {/* Filtros */}
          <div className="space-y-3">
            <div className="flex gap-2 flex-wrap">
              <button onClick={() => setSubjectId("todas")} className="px-4 py-2 rounded-xl text-xs font-bold"
                style={chip(subjectId === "todas")}>
                Todas ({materials.length})
              </button>
              {subjects.map((s) => (
                <button key={s.id} onClick={() => setSubjectId(s.id)} className="px-4 py-2 rounded-xl text-xs font-bold"
                  style={chip(subjectId === s.id, s.color)}>
                  {s.icon} {s.name} ({s.count})
                </button>
              ))}
            </div>
            <div className="flex gap-2 flex-wrap items-center">
              {(["todos", "video", "pdf"] as const).map((t) => (
                <button key={t} onClick={() => setType(t)} className="px-3 py-1.5 rounded-lg text-xs font-semibold"
                  style={chip(type === t, "#60a5fa")}>
                  {t === "todos" ? "Tudo" : t === "video" ? "🎬 Videoaulas" : "📄 PDFs"}
                </button>
              ))}
              <select value={bimester} onChange={(e) => setBimester(e.target.value)}
                className="ml-auto px-3 py-1.5 rounded-lg text-xs text-white outline-none"
                style={{ background: "rgba(255,255,255,0.07)", border: "1px solid rgba(255,255,255,0.1)" }}>
                <option value="todos" style={{ background: "#0a1638" }}>Todos os bimestres</option>
                {[1, 2, 3, 4].map((b) => (
                  <option key={b} value={String(b)} style={{ background: "#0a1638" }}>{b}º Bimestre</option>
                ))}
              </select>
            </div>
          </div>

          {filtered.length === 0 ? (
            <p className="text-sm text-center py-10" style={{ color: "rgba(255,255,255,0.35)" }}>
              Nenhum material com esses filtros.
            </p>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {filtered.map((m) => {
                const isVideo = m.material_type === "video";
                const color = m.subject_color || "#f0c040";
                const size = formatSize(m.file_size_bytes);
                return (
                  <button key={m.id} onClick={() => setViewing(m)}
                    className="text-left rounded-2xl overflow-hidden transition-all duration-200 hover:scale-[1.02]"
                    style={{ background: "rgba(255,255,255,0.04)", border: "1px solid rgba(255,255,255,0.08)" }}>
                    <div className="flex items-center justify-center py-7"
                      style={{ background: isVideo ? "rgba(96,165,250,0.08)" : "rgba(240,192,64,0.06)" }}>
                      <span className="text-5xl">{isVideo ? "🎬" : "📄"}</span>
                    </div>
                    <div className="px-4 py-3 space-y-1">
                      <p className="text-xs font-semibold" style={{ color }}>
                        {m.subject_name}{m.bimester ? ` · ${m.bimester}º Bim.` : ""}
                      </p>
                      <p className="text-sm font-bold text-white line-clamp-2">{m.title}</p>
                      <p className="text-xs" style={{ color: "rgba(255,255,255,0.35)" }}>
                        {isVideo ? "Videoaula" : m.has_file ? `PDF${size ? ` · ${size}` : ""}` : "Link externo"} · {m.creator_name}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </>
      )}

      {viewing && <MaterialViewer material={viewing} onClose={() => setViewing(null)} />}
    </div>
  );
}
