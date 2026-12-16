"use client";

import { useState } from "react";
import { useQuery } from "../../_lib/useQuery";
import LoadError from "./LoadError";
import { comunicadosApi, turmasApi } from "../../_lib/api";
import { notify } from "@/app/_lib/notify";

const PRIORITY_CONFIG = {
  urgente:     { label: "Urgente",     color: "#f87171", bg: "rgba(248,113,113,0.1)",  icon: "🚨" },
  informativo: { label: "Informativo", color: "#60a5fa", bg: "rgba(96,165,250,0.1)",   icon: "ℹ️" },
  normal:      { label: "Normal",      color: "rgba(255,255,255,0.5)", bg: "rgba(255,255,255,0.06)", icon: "📢" },
};

type Priority = keyof typeof PRIORITY_CONFIG;

const ROLE_LABEL: Record<string, string> = {
  admin: "Direção",
  pedagogico: "Coordenação",
  professor: "Professor(a)",
  super_admin: "Administração geral",
};

interface Comunicado {
  id: string;
  title: string;
  content: string;
  priority: Priority;
  published_at: string;
  expires_on: string | null;
  expired: boolean;
  class_id: string | null;
  class_name: string | null;
  creator_name: string;
  creator_role: string;
  can_delete: boolean;
}

interface Turma { id: string; full_name: string | null; name: string }

interface Props {
  canCreate?: boolean;
}

function localToday() {
  return new Date().toLocaleDateString("sv-SE");
}

function fmtDate(iso: string) {
  const d = iso.length === 10 ? new Date(iso + "T12:00:00") : new Date(iso);
  return d.toLocaleDateString("pt-BR", { day: "2-digit", month: "short", year: "numeric" });
}

export default function ComunicadosManager({ canCreate = true }: Props) {
  const { data, loading, error, refetch } = useQuery<Comunicado[]>(
    () => comunicadosApi.list({ incluir_expirados: "1" }) as Promise<Comunicado[]>
  );
  const { data: turmas, error: turmasError, refetch: retryTurmas } = useQuery<Turma[]>(
    canCreate ? () => turmasApi.list() as Promise<Turma[]> : null
  );

  const [creating, setCreating] = useState(false);
  const [title,    setTitle]    = useState("");
  const [content,  setContent]  = useState("");
  const [priority, setPriority] = useState<Priority>("normal");
  const [target,   setTarget]   = useState("");   // "" = escola toda
  const [expires,  setExpires]  = useState("");
  const [saving,   setSaving]   = useState(false);
  const [busyId,   setBusyId]   = useState<string | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);

  const items = data ?? [];
  const active = items.filter((a) => !a.expired).length;
  const valid = title.trim() !== "" && content.trim() !== "";

  function resetForm() {
    setTitle(""); setContent(""); setPriority("normal"); setTarget(""); setExpires("");
  }

  async function create() {
    if (!valid || saving) return;
    setSaving(true);
    try {
      await comunicadosApi.create({
        title: title.trim(),
        content: content.trim(),
        priority,
        class_id: target || null,
        expires_at: expires || null,
      });
      resetForm();
      setCreating(false);
      refetch();
    } catch (err) {
      notify(err instanceof Error ? err.message : "Erro ao publicar comunicado.");
    } finally {
      setSaving(false);
    }
  }

  async function remove(ann: Comunicado) {
    if (busyId) return;
    if (!confirm(`Remover o comunicado "${ann.title}"? Ele some para todos que o recebem.`)) return;
    setBusyId(ann.id);
    try {
      await comunicadosApi.delete(ann.id);
    } catch (err) {
      notify(err instanceof Error ? err.message : "Erro ao remover comunicado.");
    } finally {
      setBusyId(null);
      refetch();
    }
  }

  const labelStyle = { color: "rgba(255,255,255,0.5)" };
  const fieldStyle = { background: "rgba(255,255,255,0.07)", border: "1px solid rgba(240,192,64,0.25)" };

  return (
    <div className="p-6 space-y-5">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-white" style={{ fontFamily: "'Space Grotesk',sans-serif" }}>
            Comunicados
          </h1>
          <p className="text-sm mt-0.5" style={{ color: "rgba(255,255,255,0.4)" }}>
            {loading && !data ? "Carregando..." :
              `${active} comunicado${active !== 1 ? "s" : ""} no ar${items.length > active ? ` · ${items.length - active} expirado${items.length - active !== 1 ? "s" : ""}` : ""}`}
          </p>
        </div>
        {canCreate && !creating && (
          <button onClick={() => setCreating(true)}
            className="flex items-center gap-2 px-5 py-3 rounded-xl font-bold text-sm"
            style={{ background: "linear-gradient(135deg,#f0c040,#eab308)", color: "#0a1638", fontFamily: "'Space Grotesk',sans-serif", boxShadow: "0 4px 20px rgba(240,192,64,0.3)" }}>
            + Novo Comunicado
          </button>
        )}
      </div>

      {/* Formulário */}
      {creating && (
        <div className="rounded-2xl p-5 space-y-4"
          style={{ background: "rgba(240,192,64,0.05)", border: "1px solid rgba(240,192,64,0.2)" }}>
          <h2 className="text-sm font-bold text-white">Novo Comunicado</h2>

          <div>
            <label className="text-xs font-semibold mb-1.5 block" style={labelStyle}>Para *</label>
            <select value={target} onChange={(e) => setTarget(e.target.value)}
              className="w-full px-4 py-3 rounded-xl text-sm text-white outline-none" style={fieldStyle}>
              <option value="" style={{ background: "#0a1638" }}>🏫 Toda a escola (alunos, responsáveis e equipe)</option>
              {(turmas ?? []).map((t) => (
                <option key={t.id} value={t.id} style={{ background: "#0a1638" }}>
                  👥 {t.full_name || t.name}
                </option>
              ))}
            </select>
            {turmasError && <div className="mt-2"><LoadError compact what="as turmas" error={turmasError} onRetry={retryTurmas} /></div>}
            <p className="text-[11px] mt-1" style={{ color: "rgba(255,255,255,0.35)" }}>
              {target ? "Só os alunos dessa turma e os responsáveis deles vão ver." : "Todos os alunos e responsáveis da unidade vão ver."}
            </p>
          </div>

          <div>
            <label className="text-xs font-semibold mb-1.5 block" style={labelStyle}>Título *</label>
            <input type="text" placeholder="Título do comunicado..." maxLength={255}
              value={title} onChange={(e) => setTitle(e.target.value)}
              className="w-full px-4 py-3 rounded-xl text-sm text-white placeholder-white/30 outline-none" style={fieldStyle}
            />
          </div>
          <div>
            <label className="text-xs font-semibold mb-1.5 block" style={labelStyle}>Conteúdo *</label>
            <textarea rows={4} placeholder="Escreva o comunicado..."
              value={content} onChange={(e) => setContent(e.target.value)}
              className="w-full px-4 py-3 rounded-xl text-sm text-white placeholder-white/30 outline-none resize-none" style={fieldStyle}
            />
          </div>

          <div className="flex flex-wrap gap-6">
            <div>
              <label className="text-xs font-semibold mb-2 block" style={labelStyle}>Prioridade</label>
              <div className="flex gap-2">
                {(["normal", "informativo", "urgente"] as const).map((p) => {
                  const cfg = PRIORITY_CONFIG[p];
                  return (
                    <button key={p} type="button" onClick={() => setPriority(p)}
                      className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold transition-all duration-150"
                      style={{
                        background: priority === p ? cfg.bg : "rgba(255,255,255,0.05)",
                        color: priority === p ? cfg.color : "rgba(255,255,255,0.4)",
                        border: `1px solid ${priority === p ? cfg.color + "40" : "rgba(255,255,255,0.08)"}`,
                      }}>
                      {cfg.icon} {cfg.label}
                    </button>
                  );
                })}
              </div>
            </div>
            <div>
              <label className="text-xs font-semibold mb-2 block" style={labelStyle}>Fica no ar até (opcional)</label>
              <div className="flex items-center gap-2">
                <input type="date" min={localToday()} value={expires} onChange={(e) => setExpires(e.target.value)}
                  className="px-3 py-2 rounded-xl text-sm text-white outline-none" style={{ ...fieldStyle, colorScheme: "dark" }}
                />
                {expires && (
                  <button type="button" onClick={() => setExpires("")} className="text-xs" style={{ color: "rgba(255,255,255,0.4)" }}>
                    limpar
                  </button>
                )}
              </div>
            </div>
          </div>

          <div className="flex gap-3">
            <button onClick={() => { resetForm(); setCreating(false); }}
              className="flex-1 py-3 rounded-xl font-semibold text-sm"
              style={{ background: "rgba(255,255,255,0.06)", color: "rgba(255,255,255,0.5)" }}>
              Cancelar
            </button>
            <button onClick={create} disabled={!valid || saving}
              className="flex-1 py-3 rounded-xl font-bold text-sm transition-all duration-150"
              style={{
                background: valid && !saving ? "linear-gradient(135deg,#f0c040,#eab308)" : "rgba(255,255,255,0.06)",
                color: valid && !saving ? "#0a1638" : "rgba(255,255,255,0.25)",
                fontFamily: "'Space Grotesk',sans-serif",
              }}>
              {saving ? "Publicando..." : "📢 Publicar"}
            </button>
          </div>
        </div>
      )}

      {error && (
        <div className="rounded-xl px-4 py-3 text-sm" style={{ background: "rgba(248,113,113,0.1)", color: "#f87171" }}>
          {error}
        </div>
      )}

      {!loading && !error && items.length === 0 && (
        <div className="rounded-2xl p-10 text-center" style={{ background: "rgba(255,255,255,0.03)", border: "1px dashed rgba(255,255,255,0.1)" }}>
          <p className="text-3xl mb-2">📭</p>
          <p className="text-sm" style={{ color: "rgba(255,255,255,0.5)" }}>Nenhum comunicado publicado ainda.</p>
        </div>
      )}

      {/* Lista */}
      <div className="space-y-3">
        {items.map((ann) => {
          const cfg = PRIORITY_CONFIG[ann.priority] ?? PRIORITY_CONFIG.normal;
          const isOpen = expanded === ann.id;
          return (
            <div key={ann.id} className="rounded-2xl overflow-hidden"
              style={{ background: cfg.bg, border: `1px solid ${cfg.color}25`, opacity: ann.expired ? 0.55 : 1 }}>
              <div className="px-5 py-4 flex items-start gap-3">
                <span className="text-xl shrink-0 mt-0.5">{cfg.icon}</span>
                <div className="flex-1 min-w-0">
                  <button className="text-left w-full" onClick={() => setExpanded(isOpen ? null : ann.id)}>
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-sm font-bold text-white">{ann.title}</p>
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-full"
                        style={ann.class_id
                          ? { background: "rgba(167,139,250,0.15)", color: "#a78bfa" }
                          : { background: "rgba(240,192,64,0.12)", color: "#f0c040" }}>
                        {ann.class_id ? `👥 ${ann.class_name ?? "Turma"}` : "🏫 Escola toda"}
                      </span>
                      {ann.expired && (
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-full"
                          style={{ background: "rgba(255,255,255,0.08)", color: "rgba(255,255,255,0.5)" }}>
                          Expirado
                        </span>
                      )}
                    </div>
                    <p className="text-xs mt-0.5" style={{ color: "rgba(255,255,255,0.4)" }}>
                      {ann.creator_name} · {ROLE_LABEL[ann.creator_role] ?? ann.creator_role} · {fmtDate(ann.published_at)}
                      {ann.expires_on && !ann.expired && ` · no ar até ${fmtDate(ann.expires_on)}`}
                      {ann.expires_on && ann.expired && ` · expirou em ${fmtDate(ann.expires_on)}`}
                    </p>
                  </button>
                  {isOpen && (
                    <p className="text-sm mt-3 leading-relaxed whitespace-pre-line" style={{ color: "rgba(255,255,255,0.8)" }}>
                      {ann.content}
                    </p>
                  )}
                </div>
                <div className="flex gap-1.5 shrink-0">
                  <button onClick={() => setExpanded(isOpen ? null : ann.id)}
                    className="w-7 h-7 rounded-lg flex items-center justify-center text-xs"
                    style={{ background: "rgba(255,255,255,0.07)", color: "rgba(255,255,255,0.4)" }}>
                    {isOpen ? "▲" : "▼"}
                  </button>
                  {canCreate && ann.can_delete && (
                    <button onClick={() => remove(ann)} disabled={busyId === ann.id} title="Remover"
                      className="w-7 h-7 rounded-lg flex items-center justify-center text-xs"
                      style={{ background: "rgba(248,113,113,0.1)", color: "#f87171", opacity: busyId === ann.id ? 0.5 : 1 }}>
                      🗑
                    </button>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
