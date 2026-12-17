"use client";

import { useState } from "react";
import { subjectsApi, schoolsApi } from "../../../_lib/api";
import { useQuery } from "../../../_lib/useQuery";
import LoadError from "../../_components/LoadError";
import { subjectStyle } from "../../_lib/subjectStyle";
import { notify } from "@/app/_lib/notify";
import { deactivateSubjectText } from "../../_lib/dashboardUtils";

interface Subject {
  used_in?: string[];
  id: string; name: string; code: string | null; color: string | null;
  icon: string | null; active: boolean; school_name: string; school_id: string;
}
interface School { id: string; name: string; city: string; state: string; }

// ── Sub-components OUTSIDE to avoid remount ───────────────────
function Field({ label, value, onChange, placeholder = "", type = "text" }: {
  label: string; value: string; onChange: (v: string) => void; placeholder?: string; type?: string;
}) {
  return (
    <div>
      <label className="text-xs font-semibold mb-1.5 block" style={{ color: "rgba(255,255,255,0.5)" }}>{label}</label>
      <input type={type} value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)}
        className="w-full px-4 py-2.5 rounded-xl text-sm text-white placeholder-white/30 outline-none"
        style={{ background: "rgba(255,255,255,0.07)", border: "1px solid rgba(255,255,255,0.1)" }} />
    </div>
  );
}


const EMPTY_SUBJECT = { name: "", code: "", color: "#6366f1", icon: "📚", school_id: "" };

const PRESET_COLORS = [
  "#6366f1","#8b5cf6","#ec4899","#f43f5e","#f0c040","#f97316",
  "#22c55e","#14b8a6","#06b6d4","#3b82f6","#a78bfa","#94a3b8",
];

const PRESET_ICONS = ["📚","🔢","✏️","🔬","🌍","🎨","🏃","🎵","💻","⚗️","📐","🗺","🌱","🏛","📖","🧩"];

export default function ConfigPage() {
  // General config

  // Subjects
  const [selectedSchool, setSelectedSchool] = useState("");
  const [subjectModal,   setSubjectModal]   = useState<"add" | "edit" | null>(null);
  const [subjectForm,    setSubjectForm]    = useState({ ...EMPTY_SUBJECT });
  const [editSubjectId,  setEditSubjectId]  = useState<string | null>(null);
  const [savingSub,      setSavingSub]      = useState(false);
  // Na criação, ícone e cor acompanham o nome até a pessoa escolher outros
  const [styleTouched,   setStyleTouched]   = useState(false);

  const { data: schools, refetch: retrySchools, error: schoolsError } = useQuery<School[]>(
    () => schoolsApi.list() as Promise<School[]>, []
  );
  const { data: subjects, loading: loadSub, refetch: refetchSub, error: subjectsError } = useQuery<Subject[]>(
    () => subjectsApi.list(selectedSchool ? { school_id: selectedSchool } : undefined) as Promise<Subject[]>,
    [selectedSchool]
  );

  function openAddSubject() {
    setSubjectForm({ ...EMPTY_SUBJECT, school_id: selectedSchool });
    setEditSubjectId(null);
    setStyleTouched(false);
    setSubjectModal("add");
  }
  function openEditSubject(s: Subject) {
    setSubjectForm({ name: s.name, code: s.code ?? "", color: s.color ?? "#6366f1", icon: s.icon ?? "📚", school_id: s.school_id });
    setEditSubjectId(s.id);
    setSubjectModal("edit");
  }

  async function handleSaveSubject() {
    if (!subjectForm.name.trim()) return;
    setSavingSub(true);
    try {
      if (subjectModal === "edit" && editSubjectId) {
        await subjectsApi.update(editSubjectId, subjectForm);
      } else {
        await subjectsApi.create(subjectForm);
      }
      setSubjectModal(null);
      refetchSub();
    } catch (err) {
      notify(err instanceof Error ? err.message : "Erro ao salvar disciplina.");
    } finally { setSavingSub(false); }
  }

  // Agrupa por unidade (com "Todas as unidades" fica uma seção por unidade)
  const groups = (() => {
    const map = new Map<string, { school: string; items: Subject[] }>();
    for (const s of subjects ?? []) {
      const g = map.get(s.school_id) ?? { school: s.school_name, items: [] };
      g.items.push(s);
      map.set(s.school_id, g);
    }
    return [...map.values()]
      .sort((a, b) => a.school.localeCompare(b.school, "pt-BR"))
      .map((g) => ({ ...g, items: g.items.sort((a, b) => a.name.localeCompare(b.name, "pt-BR")) }));
  })();

  async function handleDeleteSubject(s: Subject) {
    if (!confirm(deactivateSubjectText(s.name, s.used_in))) return;
    try {
      await subjectsApi.delete(s.id);
      refetchSub();
    } catch (err) {
      notify(err instanceof Error ? err.message : "Erro ao desativar disciplina.");
    }
  }


  if (schoolsError ?? subjectsError) return <LoadError error={schoolsError ?? subjectsError} onRetry={() => { if (schoolsError) retrySchools(); if (subjectsError) refetchSub(); }} />;

  return (
    <div className="p-6 space-y-6 max-w-5xl">

      {/* ── Disciplinas por escola ── */}
      <section>
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-base font-bold text-white flex items-center gap-2">🎯 Disciplinas</h2>
          <button onClick={openAddSubject}
            className="flex items-center gap-1.5 px-4 py-2 rounded-xl text-sm font-bold"
            style={{ background: "linear-gradient(135deg,#f0c040,#eab308)", color: "#0a1638", fontFamily: "'Space Grotesk',sans-serif" }}>
            + Nova Disciplina
          </button>
        </div>

        {/* School filter */}
        <div className="mb-3">
          <select value={selectedSchool} onChange={(e) => setSelectedSchool(e.target.value)}
            className="w-full px-4 py-2.5 rounded-xl text-sm text-white outline-none"
            style={{ background: "rgba(255,255,255,0.07)", border: "1px solid rgba(255,255,255,0.1)" }}>
            <option value="" style={{ background: "#0d1a3a" }}>Todas as unidades</option>
            {(schools ?? []).map((s) => (
              <option key={s.id} value={s.id} style={{ background: "#0d1a3a" }}>{s.name}</option>
            ))}
          </select>
        </div>

        {loadSub && (
          <div className="text-center py-8">
            <div className="w-6 h-6 border-2 rounded-full animate-spin mx-auto"
              style={{ borderColor: "#f0c040", borderTopColor: "transparent" }} />
          </div>
        )}

        {!loadSub && (!subjects || subjects.length === 0) && (
          <div className="text-center py-8 rounded-2xl"
            style={{ background: "rgba(255,255,255,0.02)", border: "1px dashed rgba(255,255,255,0.1)" }}>
            <p className="text-sm font-semibold text-white">Nenhuma disciplina cadastrada</p>
            <p className="text-xs mt-1" style={{ color: "rgba(255,255,255,0.35)" }}>
              {selectedSchool ? "Nenhuma disciplina para esta unidade." : "Selecione uma unidade ou crie a primeira disciplina."}
            </p>
          </div>
        )}

        {!loadSub && subjects && subjects.length > 0 && (
          <div className="space-y-6">
            {groups.map((g) => (
            <div key={g.school}>
              {!selectedSchool && (
                <div className="flex items-baseline gap-2 mb-2">
                  <h3 className="text-sm font-bold" style={{ color: "#f0c040" }}>🏛 {g.school}</h3>
                  <span className="text-xs" style={{ color: "rgba(255,255,255,0.35)" }}>
                    {g.items.length} disciplina{g.items.length === 1 ? "" : "s"}
                  </span>
                </div>
              )}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
            {g.items.map((s) => {
              // Disciplinas antigas sem ícone próprio ganham o sugerido pelo nome
              const generic = !s.icon || s.icon === "📚";
              const st = generic ? subjectStyle(s.name) : null;
              const icon = st?.icon ?? s.icon ?? "📚";
              const color = (generic && (!s.color || s.color === "#6366f1") ? st?.color : s.color) ?? "#6366f1";
              return (
              <div key={s.id} className="flex items-center gap-3 px-4 py-3 rounded-xl"
                style={{ background: "rgba(255,255,255,0.03)", border: "1px solid rgba(255,255,255,0.07)" }}>
                <div className="w-9 h-9 rounded-xl flex items-center justify-center text-lg shrink-0"
                  style={{ background: `${color}20`, border: `1px solid ${color}40` }}>
                  {icon}
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-semibold text-white truncate">
                    {s.name}
                    {!s.active && <span className="ml-2 text-[10px] px-1.5 py-0.5 rounded-full align-middle" style={{ background: "rgba(248,113,113,0.15)", color: "#f87171" }}>inativa</span>}
                  </p>
                  <p className="text-xs" style={{ color: "rgba(255,255,255,0.35)" }}>
                    {s.code ?? "sem código"}
                  </p>
                </div>
                <div className="flex gap-1.5">
                  <button onClick={() => openEditSubject(s)} title="Editar" aria-label="Editar"
                    className="w-7 h-7 rounded-lg flex items-center justify-center text-xs"
                    style={{ background: "rgba(240,192,64,0.1)", color: "#f0c040" }}>✏️</button>
                  <button onClick={() => handleDeleteSubject(s)} title="Desativar" aria-label="Desativar"
                    className="w-7 h-7 rounded-lg flex items-center justify-center text-xs"
                    style={{ background: "rgba(248,113,113,0.1)", color: "#f87171" }}>🗑</button>
                </div>
              </div>
              );
            })}
              </div>
            </div>
            ))}
          </div>
        )}
      </section>

      <div className="h-px" style={{ background: "rgba(255,255,255,0.07)" }} />


      {/* ── Subject Modal ── */}
      {subjectModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 modal-backdrop"
          onClick={(e) => { if (e.target === e.currentTarget) setSubjectModal(null); }}>
          <div className="w-full max-w-md rounded-3xl p-6 space-y-4"
            style={{ background: "#0d1a3a", border: "1px solid rgba(240,192,64,0.2)" }}>
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold text-white" style={{ fontFamily: "'Space Grotesk',sans-serif" }}>
                {subjectModal === "edit" ? "Editar Disciplina" : "Nova Disciplina"}
              </h2>
              <button onClick={() => setSubjectModal(null)}
                className="w-8 h-8 rounded-xl flex items-center justify-center"
                style={{ background: "rgba(255,255,255,0.08)", color: "rgba(255,255,255,0.5)" }}>✕</button>
            </div>

            {/* School selector (only on add) */}
            {subjectModal === "add" && (
              <div>
                <label className="text-xs font-semibold mb-1.5 block" style={{ color: "rgba(255,255,255,0.5)" }}>Unidade *</label>
                <select value={subjectForm.school_id} onChange={(e) => setSubjectForm((p) => ({ ...p, school_id: e.target.value }))}
                  className="w-full px-4 py-2.5 rounded-xl text-sm text-white outline-none"
                  style={{ background: "rgba(255,255,255,0.07)", border: "1px solid rgba(255,255,255,0.1)" }}>
                  <option value="" style={{ background: "#0d1a3a" }}>Selecionar unidade…</option>
                  {(schools ?? []).map((s) => (
                    <option key={s.id} value={s.id} style={{ background: "#0d1a3a" }}>{s.name}</option>
                  ))}
                </select>
              </div>
            )}

            <Field label="Nome da Disciplina *" value={subjectForm.name}
              placeholder="Ex: Matemática" onChange={(v) => setSubjectForm((p) => ({
                ...p, name: v,
                ...(subjectModal === "add" && !styleTouched ? subjectStyle(v || null) : {}),
              }))} />
            <Field label="Código" value={subjectForm.code}
              placeholder="Ex: MAT" onChange={(v) => setSubjectForm((p) => ({ ...p, code: v }))} />

            {/* Icon picker */}
            <div>
              <label className="text-xs font-semibold mb-1.5 block" style={{ color: "rgba(255,255,255,0.5)" }}>Ícone</label>
              <div className="flex flex-wrap gap-2">
                {PRESET_ICONS.map((ic) => (
                  <button key={ic} type="button" onClick={() => { setStyleTouched(true); setSubjectForm((p) => ({ ...p, icon: ic })); }}
                    className="w-9 h-9 rounded-xl flex items-center justify-center text-lg"
                    style={{ background: subjectForm.icon === ic ? "rgba(240,192,64,0.2)" : "rgba(255,255,255,0.05)", border: `1px solid ${subjectForm.icon === ic ? "rgba(240,192,64,0.4)" : "rgba(255,255,255,0.08)"}` }}>
                    {ic}
                  </button>
                ))}
              </div>
            </div>

            {/* Color picker */}
            <div>
              <label className="text-xs font-semibold mb-1.5 block" style={{ color: "rgba(255,255,255,0.5)" }}>Cor</label>
              <div className="flex flex-wrap gap-2">
                {PRESET_COLORS.map((c) => (
                  <button key={c} type="button" onClick={() => { setStyleTouched(true); setSubjectForm((p) => ({ ...p, color: c })); }}
                    className="w-7 h-7 rounded-lg"
                    style={{ background: c, border: subjectForm.color === c ? "3px solid white" : "2px solid transparent", outline: subjectForm.color === c ? `2px solid ${c}` : "none" }} />
                ))}
              </div>
            </div>

            {/* Preview */}
            <div className="flex items-center gap-3 px-4 py-3 rounded-xl"
              style={{ background: "rgba(255,255,255,0.03)", border: "1px solid rgba(255,255,255,0.07)" }}>
              <div className="w-9 h-9 rounded-xl flex items-center justify-center text-lg"
                style={{ background: `${subjectForm.color}20`, border: `1px solid ${subjectForm.color}40` }}>
                {subjectForm.icon}
              </div>
              <div>
                <p className="text-sm font-semibold text-white">{subjectForm.name || "Nome da Disciplina"}</p>
                {subjectForm.code && <p className="text-xs" style={{ color: "rgba(255,255,255,0.4)" }}>{subjectForm.code}</p>}
              </div>
            </div>

            <div className="flex gap-3 pt-1">
              <button onClick={() => setSubjectModal(null)}
                className="flex-1 py-3 rounded-2xl font-semibold text-sm"
                style={{ background: "rgba(255,255,255,0.06)", color: "rgba(255,255,255,0.5)" }}>
                Cancelar
              </button>
              <button onClick={handleSaveSubject}
                disabled={!subjectForm.name.trim() || (subjectModal === "add" && !subjectForm.school_id) || savingSub}
                className="flex-1 py-3 rounded-2xl font-bold text-sm disabled:opacity-50"
                style={{ background: "linear-gradient(135deg,#f0c040,#eab308)", color: "#0a1638", fontFamily: "'Space Grotesk',sans-serif" }}>
                {savingSub ? "Salvando…" : subjectModal === "edit" ? "Salvar →" : "Criar →"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
