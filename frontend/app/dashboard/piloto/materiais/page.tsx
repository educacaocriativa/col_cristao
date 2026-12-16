"use client";

import { useRef, useState } from "react";
import { materiaisApi } from "../../../_lib/api";
import { useQuery } from "../../../_lib/useQuery";
import LoadError from "../../_components/LoadError";
import MaterialViewer, { formatSize, type MaterialItem } from "../../_components/MaterialViewer";
import { notify } from "@/app/_lib/notify";

interface Subject { subject_id: string; name: string; color: string | null; icon: string | null; }

type UploadType = "video" | "pdf";
type PdfSource = "arquivo" | "link";

const EMPTY_FORM = { title: "", description: "", vimeo_id: "", file_url: "", bimester: "", subject_id: "" };
const INPUT_STYLE = { background: "rgba(255,255,255,0.07)", border: "1px solid rgba(255,255,255,0.1)" };

export default function MateriaisPage() {
  const [activeSubjectId, setActiveSubjectId] = useState<string>("");
  const [tab, setTab]                          = useState<UploadType>("video");
  const [showUpload, setShowUpload]            = useState(false);
  const [uploadType, setUploadType]            = useState<UploadType>("video");
  const [pdfSource, setPdfSource]              = useState<PdfSource>("arquivo");
  const [file, setFile]                        = useState<File | null>(null);
  const [saving, setSaving]                    = useState(false);
  const [viewing, setViewing]                  = useState<MaterialItem | null>(null);
  const [form, setForm]                        = useState({ ...EMPTY_FORM });
  const pressedOnBackdrop = useRef(false);

  // Só as disciplinas que o professor leciona
  const { data: subjectsData, loading: subjectsLoading, refetch: retrySubjectsData, error: subjectsDataError } = useQuery<Subject[]>(
    () => materiaisApi.disciplinas() as Promise<Subject[]>,
    []
  );
  const subjects = subjectsData ?? [];
  const effectiveSubjectId = activeSubjectId || subjects[0]?.subject_id || "";

  const { data: materials, loading, refetch, error: materialsError } = useQuery<MaterialItem[]>(
    effectiveSubjectId
      ? () => materiaisApi.list({ subject_id: effectiveSubjectId }) as Promise<MaterialItem[]>
      : null,
    [effectiveSubjectId]
  );

  const allMats = materials ?? [];
  const videos  = allMats.filter((m) => m.material_type === "video");
  const pdfs    = allMats.filter((m) => m.material_type !== "video");
  const activeSubject = subjects.find((s) => s.subject_id === effectiveSubjectId);

  function openUpload() {
    setForm({ ...EMPTY_FORM, subject_id: effectiveSubjectId });
    setUploadType(tab);
    setPdfSource("arquivo");
    setFile(null);
    setShowUpload(true);
  }

  const canSave = !!form.title.trim() && !!form.subject_id && (
    uploadType === "video" ? !!form.vimeo_id.trim()
      : pdfSource === "arquivo" ? !!file : !!form.file_url.trim()
  );

  async function handleCreate() {
    if (!canSave || saving) return;
    setSaving(true);
    try {
      if (uploadType === "pdf" && pdfSource === "arquivo" && file) {
        const fd = new FormData();
        fd.append("file", file);
        fd.append("title", form.title);
        fd.append("subject_id", form.subject_id);
        if (form.description.trim()) fd.append("description", form.description);
        if (form.bimester) fd.append("bimester", form.bimester);
        await materiaisApi.upload(fd);
      } else {
        await materiaisApi.create({
          subject_id: form.subject_id,
          title: form.title,
          description: form.description || null,
          material_type: uploadType,
          vimeo_id: uploadType === "video" ? form.vimeo_id : null,
          file_url: uploadType === "pdf" ? form.file_url : null,
          bimester: form.bimester ? Number(form.bimester) : null,
        });
      }
      setShowUpload(false);
      setActiveSubjectId(form.subject_id);
      setTab(uploadType);
      refetch();
    } catch (err) {
      if (err instanceof Error && err.message === "DEMO_READONLY") return;
      notify(err instanceof Error ? err.message : "Erro ao salvar material.");
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(m: MaterialItem) {
    if (!confirm(`Remover "${m.title}"? Os alunos deixarão de ver este material.`)) return;
    try {
      await materiaisApi.delete(m.id);
    } catch (err) {
      if (!(err instanceof Error && err.message === "DEMO_READONLY")) {
        notify(err instanceof Error ? err.message : "Erro ao remover material.");
      }
    }
    refetch();
  }

  function MaterialRow({ m }: { m: MaterialItem }) {
    const isVideo = m.material_type === "video";
    const size = formatSize(m.file_size_bytes);
    return (
      <div className="flex items-center gap-3 px-4 py-3 rounded-xl"
        style={{ background: "rgba(255,255,255,0.03)", border: "1px solid rgba(255,255,255,0.07)" }}>
        <div className="w-10 h-10 rounded-xl flex items-center justify-center text-xl shrink-0"
          style={{ background: isVideo ? "rgba(96,165,250,0.12)" : "rgba(240,192,64,0.1)" }}>
          {isVideo ? "🎬" : m.has_file ? "📄" : "🔗"}
        </div>
        <div className="flex-1 min-w-0">
          <p className="text-sm font-semibold text-white truncate">{m.title}</p>
          <div className="flex items-center gap-2 mt-0.5 flex-wrap text-xs" style={{ color: "rgba(255,255,255,0.35)" }}>
            {isVideo && m.vimeo_id && <span className="font-mono">vimeo/{m.vimeo_id}{m.vimeo_hash ? " · não listado" : ""}</span>}
            {!isVideo && (m.has_file ? <span>PDF enviado{size ? ` · ${size}` : ""}</span> : <span>Link externo</span>)}
            {m.bimester && <span>· {m.bimester}º Bim.</span>}
            {!m.can_delete && <span>· por {m.creator_name}</span>}
          </div>
        </div>
        <button onClick={() => setViewing(m)}
          className="px-3 py-2 rounded-lg text-xs font-semibold shrink-0"
          style={{ background: "rgba(255,255,255,0.06)", color: "rgba(255,255,255,0.7)" }}>
          👁 Ver
        </button>
        {m.can_delete && (
          <button onClick={() => handleDelete(m)} title="Remover"
            className="w-8 h-8 rounded-lg flex items-center justify-center text-xs shrink-0"
            style={{ background: "rgba(248,113,113,0.1)", color: "#f87171" }}>
            🗑
          </button>
        )}
      </div>
    );
  }

  if (subjectsDataError ?? materialsError) return <LoadError error={subjectsDataError ?? materialsError} onRetry={() => { if (subjectsDataError) retrySubjectsData(); if (materialsError) refetch(); }} />;

  return (
    <div className="p-6 space-y-5">
      {/* Header */}
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-2xl font-bold text-white" style={{ fontFamily: "'Space Grotesk',sans-serif" }}>
            Biblioteca Galáctica
          </h1>
          <p className="text-sm mt-0.5" style={{ color: "rgba(255,255,255,0.4)" }}>
            Videoaulas e PDFs por disciplina — os alunos das suas turmas veem tudo o que você publicar aqui
          </p>
        </div>
        {subjects.length > 0 && (
          <button onClick={openUpload}
            className="flex items-center gap-2 px-5 py-3 rounded-xl font-bold text-sm"
            style={{ background: "linear-gradient(135deg,#f0c040,#eab308)", color: "#0a1638", fontFamily: "'Space Grotesk',sans-serif", boxShadow: "0 4px 20px rgba(240,192,64,0.3)" }}>
            + Novo Material
          </button>
        )}
      </div>

      {!subjectsLoading && subjects.length === 0 && (
        <div className="flex flex-col items-center gap-3 py-16 text-center">
          <span className="text-5xl">📚</span>
          <p className="text-base font-bold text-white">Nenhuma disciplina vinculada</p>
          <p className="text-sm" style={{ color: "rgba(255,255,255,0.4)" }}>
            Quando a coordenação vincular você a uma disciplina, poderá publicar materiais aqui.
          </p>
        </div>
      )}

      {subjects.length > 0 && (
        <>
          {/* Stats */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {[
              { icon: "🎬", label: "Videoaulas",  value: videos.length,   color: "#60a5fa" },
              { icon: "📄", label: "PDFs",        value: pdfs.length,     color: "#f0c040" },
              { icon: "📚", label: "Disciplinas", value: subjects.length, color: "#34d399" },
              { icon: "👁",  label: "Total",       value: allMats.length,  color: "#a78bfa" },
            ].map((s) => (
              <div key={s.label} className="flex flex-col items-center py-3 rounded-xl"
                style={{ background: "rgba(255,255,255,0.04)", border: "1px solid rgba(255,255,255,0.07)" }}>
                <span className="text-xl mb-1">{s.icon}</span>
                <p className="text-xl font-bold" style={{ color: s.color, fontFamily: "'Space Grotesk',sans-serif" }}>{s.value}</p>
                <p className="text-xs mt-0.5" style={{ color: "rgba(255,255,255,0.3)" }}>{s.label}</p>
              </div>
            ))}
          </div>

          <div className="flex gap-5 flex-col sm:flex-row">
            {/* Subject sidebar */}
            <div className="sm:w-44 shrink-0 flex sm:flex-col gap-1 flex-wrap">
              {subjects.map((s) => {
                const color = s.color || "#f0c040";
                const active = effectiveSubjectId === s.subject_id;
                return (
                  <button key={s.subject_id} onClick={() => setActiveSubjectId(s.subject_id)}
                    className="flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-left transition-all duration-150"
                    style={{
                      background: active ? `${color}18` : "rgba(255,255,255,0.03)",
                      border: `1px solid ${active ? color + "35" : "rgba(255,255,255,0.06)"}`,
                    }}>
                    <span>{s.icon || "📚"}</span>
                    <p className="text-xs font-semibold truncate" style={{ color: active ? color : "rgba(255,255,255,0.7)" }}>
                      {s.name}
                    </p>
                  </button>
                );
              })}
            </div>

            {/* Content area */}
            <div className="flex-1 min-w-0 space-y-4">
              {activeSubject && (
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl flex items-center justify-center text-xl"
                    style={{ background: `${activeSubject.color || "#f0c040"}20` }}>
                    {activeSubject.icon || "📚"}
                  </div>
                  <div className="flex-1">
                    <h2 className="text-base font-bold text-white">{activeSubject.name}</h2>
                    <p className="text-xs" style={{ color: "rgba(255,255,255,0.35)" }}>
                      {videos.length} videoaulas · {pdfs.length} PDFs
                    </p>
                  </div>
                  <button onClick={openUpload}
                    className="text-xs px-3 py-2 rounded-xl font-semibold"
                    style={{ background: "rgba(240,192,64,0.12)", color: "#f0c040", border: "1px solid rgba(240,192,64,0.3)" }}>
                    + Adicionar
                  </button>
                </div>
              )}

              {/* Tabs */}
              <div className="flex gap-2">
                {(["video", "pdf"] as const).map((t) => {
                  const count = t === "video" ? videos.length : pdfs.length;
                  const color = activeSubject?.color || "#f0c040";
                  return (
                    <button key={t} onClick={() => setTab(t)}
                      className="px-4 py-2 rounded-xl text-xs font-bold transition-all duration-150"
                      style={{
                        background: tab === t ? `${color}20` : "rgba(255,255,255,0.05)",
                        color: tab === t ? color : "rgba(255,255,255,0.4)",
                        border: `1px solid ${tab === t ? color + "40" : "rgba(255,255,255,0.08)"}`,
                      }}>
                      {t === "video" ? `🎬 Videoaulas (${count})` : `📄 PDFs (${count})`}
                    </button>
                  );
                })}
              </div>

              {loading && (
                <div className="text-center py-8">
                  <div className="w-8 h-8 border-2 border-t-transparent rounded-full animate-spin mx-auto"
                    style={{ borderColor: "#f0c040", borderTopColor: "transparent" }} />
                </div>
              )}

              {!loading && (
                <div className="space-y-2">
                  {(tab === "video" ? videos : pdfs).length === 0 && (
                    <p className="text-sm text-center py-6" style={{ color: "rgba(255,255,255,0.3)" }}>
                      {tab === "video" ? "Nenhuma videoaula ainda." : "Nenhum PDF ainda."}
                    </p>
                  )}
                  {(tab === "video" ? videos : pdfs).map((m) => <MaterialRow key={m.id} m={m} />)}
                </div>
              )}
            </div>
          </div>
        </>
      )}

      {viewing && <MaterialViewer material={viewing} onClose={() => setViewing(null)} />}

      {/* Upload modal */}
      {showUpload && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-4"
          style={{ background: "rgba(0,0,0,0.7)", backdropFilter: "blur(8px)" }}
          onMouseDown={(e) => { pressedOnBackdrop.current = e.target === e.currentTarget; }}
          onClick={(e) => { if (pressedOnBackdrop.current && e.target === e.currentTarget && !saving) setShowUpload(false); }}>
          <div className="w-full max-w-md rounded-3xl p-6 space-y-5 max-h-[92vh] overflow-y-auto"
            style={{ background: "#0d1a3a", border: "1px solid rgba(240,192,64,0.2)" }}>
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold text-white" style={{ fontFamily: "'Space Grotesk',sans-serif" }}>
                Adicionar Material
              </h2>
              <button onClick={() => setShowUpload(false)} disabled={saving}
                className="w-8 h-8 rounded-xl flex items-center justify-center"
                style={{ background: "rgba(255,255,255,0.08)", color: "rgba(255,255,255,0.5)" }}>
                ✕
              </button>
            </div>

            <div className="flex gap-3">
              {(["video", "pdf"] as const).map((t) => (
                <button key={t} onClick={() => setUploadType(t)}
                  className="flex-1 flex flex-col items-center gap-2 py-4 rounded-2xl text-sm font-semibold transition-all duration-150"
                  style={{
                    background: uploadType === t ? (t === "video" ? "rgba(96,165,250,0.15)" : "rgba(240,192,64,0.12)") : "rgba(255,255,255,0.04)",
                    color: uploadType === t ? (t === "video" ? "#60a5fa" : "#f0c040") : "rgba(255,255,255,0.4)",
                    border: `1px solid ${uploadType === t ? (t === "video" ? "rgba(96,165,250,0.35)" : "rgba(240,192,64,0.35)") : "rgba(255,255,255,0.08)"}`,
                  }}>
                  <span className="text-2xl">{t === "video" ? "🎬" : "📄"}</span>
                  {t === "video" ? "Videoaula (Vimeo)" : "PDF"}
                </button>
              ))}
            </div>

            <div className="space-y-3">
              <div>
                <label className="text-xs font-semibold mb-1.5 block" style={{ color: "rgba(255,255,255,0.5)" }}>Título *</label>
                <input type="text" maxLength={255}
                  placeholder={uploadType === "video" ? "Nome da videoaula…" : "Nome do documento…"}
                  value={form.title}
                  onChange={(e) => setForm((p) => ({ ...p, title: e.target.value }))}
                  className="w-full px-4 py-3 rounded-xl text-sm text-white placeholder-white/30 outline-none"
                  style={INPUT_STYLE}
                />
              </div>

              {uploadType === "video" ? (
                <div>
                  <label className="text-xs font-semibold mb-1.5 block" style={{ color: "rgba(255,255,255,0.5)" }}>ID ou link do Vimeo *</label>
                  <input type="text" placeholder="Ex: 824637892 ou https://vimeo.com/824637892"
                    value={form.vimeo_id}
                    onChange={(e) => setForm((p) => ({ ...p, vimeo_id: e.target.value }))}
                    className="w-full px-4 py-3 rounded-xl text-sm text-white placeholder-white/30 outline-none font-mono"
                    style={{ background: "rgba(255,255,255,0.07)", border: "1px solid rgba(96,165,250,0.25)" }}
                  />
                </div>
              ) : (
                <div className="space-y-2">
                  <div className="flex gap-2">
                    {(["arquivo", "link"] as const).map((src) => (
                      <button key={src} onClick={() => setPdfSource(src)}
                        className="flex-1 py-2 rounded-xl text-xs font-bold"
                        style={{
                          background: pdfSource === src ? "rgba(240,192,64,0.15)" : "rgba(255,255,255,0.04)",
                          color: pdfSource === src ? "#f0c040" : "rgba(255,255,255,0.45)",
                          border: `1px solid ${pdfSource === src ? "rgba(240,192,64,0.35)" : "rgba(255,255,255,0.08)"}`,
                        }}>
                        {src === "arquivo" ? "📤 Enviar arquivo" : "🔗 Colar link"}
                      </button>
                    ))}
                  </div>
                  {pdfSource === "arquivo" ? (
                    <label className="flex flex-col items-center justify-center gap-1 px-4 py-5 rounded-xl cursor-pointer text-center"
                      style={{ background: "rgba(255,255,255,0.04)", border: "1px dashed rgba(240,192,64,0.35)" }}>
                      <span className="text-2xl">📄</span>
                      <span className="text-sm font-semibold text-white">{file ? file.name : "Escolher arquivo PDF"}</span>
                      <span className="text-xs" style={{ color: "rgba(255,255,255,0.4)" }}>
                        {file ? formatSize(file.size) : "Máximo 50 MB · os alunos só visualizam, sem download"}
                      </span>
                      <input type="file" accept="application/pdf,.pdf" className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0] ?? null;
                          if (f && f.size > 50 * 1024 * 1024) { notify("Arquivo muito grande. Limite: 50 MB."); return; }
                          setFile(f);
                          if (f && !form.title.trim()) setForm((p) => ({ ...p, title: f.name.replace(/\.pdf$/i, "") }));
                        }} />
                    </label>
                  ) : (
                    <input type="url" placeholder="https://…"
                      value={form.file_url}
                      onChange={(e) => setForm((p) => ({ ...p, file_url: e.target.value }))}
                      className="w-full px-4 py-3 rounded-xl text-sm text-white placeholder-white/30 outline-none font-mono"
                      style={{ background: "rgba(255,255,255,0.07)", border: "1px solid rgba(240,192,64,0.25)" }}
                    />
                  )}
                </div>
              )}

              <div>
                <label className="text-xs font-semibold mb-1.5 block" style={{ color: "rgba(255,255,255,0.5)" }}>Descrição</label>
                <textarea rows={2} maxLength={2000} placeholder="Opcional"
                  value={form.description}
                  onChange={(e) => setForm((p) => ({ ...p, description: e.target.value }))}
                  className="w-full px-4 py-3 rounded-xl text-sm text-white placeholder-white/30 outline-none resize-none"
                  style={INPUT_STYLE}
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-semibold mb-1.5 block" style={{ color: "rgba(255,255,255,0.5)" }}>Disciplina *</label>
                  <select value={form.subject_id}
                    onChange={(e) => setForm((p) => ({ ...p, subject_id: e.target.value }))}
                    className="w-full px-3 py-2.5 rounded-xl text-sm text-white outline-none"
                    style={INPUT_STYLE}>
                    {subjects.map((s) => (
                      <option key={s.subject_id} value={s.subject_id} style={{ background: "#0a1638" }}>{s.name}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="text-xs font-semibold mb-1.5 block" style={{ color: "rgba(255,255,255,0.5)" }}>Bimestre</label>
                  <select value={form.bimester}
                    onChange={(e) => setForm((p) => ({ ...p, bimester: e.target.value }))}
                    className="w-full px-3 py-2.5 rounded-xl text-sm text-white outline-none"
                    style={INPUT_STYLE}>
                    <option value="" style={{ background: "#0a1638" }}>—</option>
                    {[1, 2, 3, 4].map((b) => (
                      <option key={b} value={b} style={{ background: "#0a1638" }}>{b}º Bimestre</option>
                    ))}
                  </select>
                </div>
              </div>
            </div>

            <div className="flex gap-3">
              <button onClick={() => setShowUpload(false)} disabled={saving}
                className="flex-1 py-3.5 rounded-2xl font-semibold text-sm"
                style={{ background: "rgba(255,255,255,0.06)", color: "rgba(255,255,255,0.5)" }}>
                Cancelar
              </button>
              <button onClick={handleCreate} disabled={!canSave || saving}
                className="flex-1 py-3.5 rounded-2xl font-bold text-sm disabled:opacity-50"
                style={{ background: "linear-gradient(135deg,#f0c040,#eab308)", color: "#0a1638", fontFamily: "'Space Grotesk',sans-serif" }}>
                {saving ? (uploadType === "pdf" && pdfSource === "arquivo" ? "Enviando…" : "Salvando…") : "💾 Salvar"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
