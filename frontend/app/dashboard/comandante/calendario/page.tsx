"use client";

import { useMemo, useRef, useState } from "react";
import { calendarApi, turmasApi } from "../../../_lib/api";
import { useQuery } from "../../../_lib/useQuery";
import LoadError from "../../_components/LoadError";
import { notify } from "@/app/_lib/notify";

const TYPE_CONFIG: Record<string, { label: string; color: string; bg: string; icon: string }> = {
  prova:      { label: "Prova",        color: "#f87171", bg: "rgba(248,113,113,0.12)", icon: "📋" },
  atividade:  { label: "Atividade",    color: "#60a5fa", bg: "rgba(96,165,250,0.12)",  icon: "📝" },
  feriado:    { label: "Feriado",      color: "#9ca3af", bg: "rgba(156,163,175,0.12)", icon: "🏖" },
  evento:     { label: "Evento",       color: "#ec4899", bg: "rgba(236,72,153,0.12)",  icon: "🎉" },
  reuniao:    { label: "Reunião",      color: "#10b981", bg: "rgba(16,185,129,0.12)",  icon: "👥" },
  aula:       { label: "Aula",         color: "#f0c040", bg: "rgba(240,192,64,0.12)",  icon: "📚" },
  recesso:    { label: "Recesso",      color: "#a78bfa", bg: "rgba(139,92,246,0.12)",  icon: "🌙" },
  outro:      { label: "Outro",        color: "#94a3b8", bg: "rgba(148,163,184,0.12)", icon: "📌" },
};

interface Evento {
  id: string;
  title: string;
  description: string | null;
  event_type: string;
  date: string;       // AAAA-MM-DD
  end_date: string;   // AAAA-MM-DD (igual a date quando é um dia só)
  class_id: string | null;
  class_name: string | null;
  creator_name: string;
  can_delete: boolean;
}

const MIN_DATE = "2000-01-01";
const MAX_DATE = "2100-12-31";

interface Turma { id: string; full_name: string | null; name: string }

const localToday = () => new Date().toLocaleDateString("sv-SE");
const d12 = (iso: string) => new Date(iso + "T12:00:00");

function rangeLabel(e: Evento) {
  if (!e.end_date || e.end_date === e.date) return "Dia todo";
  const fmt = (iso: string) => d12(iso).toLocaleDateString("pt-BR", { day: "2-digit", month: "short" }).replace(".", "");
  return `${fmt(e.date)} até ${fmt(e.end_date)}`;
}

export default function CalendarioPage() {
  const thisYear = new Date().getFullYear();
  const [year, setYear] = useState(thisYear);
  const [onlyUpcoming, setOnlyUpcoming] = useState(true);

  const { data, loading, error, refetch } = useQuery<Evento[]>(
    () => calendarApi.list({ year: String(year) }) as Promise<Evento[]>,
    [year]
  );
  const { data: turmas, error: turmasError, refetch: retryTurmas } = useQuery<Turma[]>(() => turmasApi.list() as Promise<Turma[]>);

  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<Evento | null>(null);
  const [title, setTitle]   = useState("");
  const [date, setDate]     = useState("");
  const [endDate, setEndDate] = useState("");
  const [type, setType]     = useState("evento");
  const [target, setTarget] = useState("");
  const [desc, setDesc]     = useState("");
  const [saving, setSaving] = useState(false);
  const formRef = useRef<HTMLDivElement>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const today = localToday();
  const events = useMemo(() => {
    const list = data ?? [];
    return onlyUpcoming && year === thisYear ? list.filter((e) => (e.end_date || e.date) >= today) : list;
  }, [data, onlyUpcoming, year, thisYear, today]);

  const grouped = useMemo(() => events.reduce<Record<string, Evento[]>>((acc, e) => {
    const month = e.date.slice(0, 7);
    (acc[month] ??= []).push(e);
    return acc;
  }, {}), [events]);

  const badYear = [date, endDate].some((d) => d !== "" && (d < MIN_DATE || d > MAX_DATE));
  const valid = title.trim() !== "" && date !== "" && !badYear && (!endDate || endDate >= date);

  function resetForm() {
    setTitle(""); setDate(""); setEndDate(""); setType("evento"); setTarget(""); setDesc("");
    setEditing(null); setAdding(false);
  }

  function openEdit(e: Evento) {
    setTitle(e.title); setDate(e.date); setEndDate(e.end_date && e.end_date !== e.date ? e.end_date : "");
    setType(e.event_type); setTarget(e.class_id ?? ""); setDesc(e.description ?? "");
    setEditing(e); setAdding(true);
    formRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  async function saveEvent() {
    if (!valid || saving) return;
    setSaving(true);
    try {
      const body = {
        title: title.trim(),
        date,
        end_date: endDate && endDate !== date ? endDate : null,
        event_type: type,
        class_id: target || null,
        description: desc.trim() || null,
      };
      if (editing) await calendarApi.update(editing.id, body);
      else await calendarApi.create(body);
      const y = Number(date.slice(0, 4));
      resetForm();
      if (y !== year) setYear(y); else refetch();
    } catch (err) {
      notify(err instanceof Error ? err.message : "Erro ao salvar evento.");
    } finally {
      setSaving(false);
    }
  }

  async function remove(e: Evento) {
    if (busyId) return;
    if (!confirm(`Remover "${e.title}" do calendário?`)) return;
    setBusyId(e.id);
    try {
      await calendarApi.delete(e.id);
      if (editing?.id === e.id) resetForm();
    } catch (err) {
      notify(err instanceof Error ? err.message : "Erro ao remover evento.");
    } finally {
      setBusyId(null);
      refetch();
    }
  }

  const labelStyle = { color: "rgba(255,255,255,0.5)" };
  const fieldStyle = { background: "rgba(255,255,255,0.07)", border: "1px solid rgba(240,192,64,0.25)", colorScheme: "dark" as const };

  return (
    <div className="p-6 space-y-5">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-2xl font-bold text-white" style={{ fontFamily: "'Space Grotesk',sans-serif" }}>
            Calendário Escolar
          </h1>
          <p className="text-sm mt-0.5" style={{ color: "rgba(255,255,255,0.4)" }}>
            Datas e eventos da unidade
          </p>
        </div>
        {!adding && (
          <button onClick={() => setAdding(true)}
            className="px-5 py-3 rounded-xl font-bold text-sm"
            style={{ background: "linear-gradient(135deg,#f0c040,#eab308)", color: "#0a1638", fontFamily: "'Space Grotesk',sans-serif" }}>
            + Novo Evento
          </button>
        )}
      </div>

      {/* Ano + filtro */}
      <div className="flex items-center gap-3 flex-wrap">
        <div className="flex items-center gap-1 rounded-xl p-1" style={{ background: "rgba(255,255,255,0.05)" }}>
          <button onClick={() => setYear((y) => y - 1)} className="w-8 h-8 rounded-lg text-sm text-white/60 hover:bg-white/10">‹</button>
          <span className="px-2 text-sm font-bold text-white">{year}</span>
          <button onClick={() => setYear((y) => y + 1)} className="w-8 h-8 rounded-lg text-sm text-white/60 hover:bg-white/10">›</button>
        </div>
        {year === thisYear && (
          <div className="flex gap-1">
            {[{ v: true, l: "Próximos" }, { v: false, l: "Ano inteiro" }].map((o) => (
              <button key={o.l} onClick={() => setOnlyUpcoming(o.v)}
                className="px-3 py-1.5 rounded-xl text-xs font-bold"
                style={{
                  background: onlyUpcoming === o.v ? "rgba(240,192,64,0.15)" : "rgba(255,255,255,0.04)",
                  color: onlyUpcoming === o.v ? "#f0c040" : "rgba(255,255,255,0.5)",
                  border: `1px solid ${onlyUpcoming === o.v ? "rgba(240,192,64,0.4)" : "rgba(255,255,255,0.07)"}`,
                }}>
                {o.l}
              </button>
            ))}
          </div>
        )}
        <span className="text-xs" style={{ color: "rgba(255,255,255,0.35)" }}>
          {loading && !data ? "Carregando..." : `${events.length} evento${events.length !== 1 ? "s" : ""}`}
        </span>
      </div>

      {/* Formulário */}
      <div ref={formRef} className="scroll-mt-24" />
      {adding && (
        <div className="rounded-2xl p-5 space-y-4"
          style={{ background: "rgba(240,192,64,0.05)", border: "1px solid rgba(240,192,64,0.2)" }}>
          <h2 className="text-sm font-bold text-white">{editing ? "Editar Evento" : "Novo Evento"}</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="sm:col-span-2">
              <label className="text-xs font-semibold mb-1.5 block" style={labelStyle}>Título *</label>
              <input type="text" placeholder="Ex.: Reunião de pais, Feriado de Natal..." value={title} maxLength={255}
                onChange={(e) => setTitle(e.target.value)}
                className="w-full px-4 py-3 rounded-xl text-sm text-white placeholder-white/30 outline-none" style={fieldStyle} />
            </div>
            <div>
              <label className="text-xs font-semibold mb-1.5 block" style={labelStyle}>Data *</label>
              <input type="date" aria-label="Data" value={date} min={MIN_DATE} max={MAX_DATE} onChange={(e) => setDate(e.target.value)}
                className="w-full px-4 py-3 rounded-xl text-sm text-white outline-none" style={fieldStyle} />
            </div>
            <div>
              <label className="text-xs font-semibold mb-1.5 block" style={labelStyle}>Até (opcional, para vários dias)</label>
              <input type="date" aria-label="Até" value={endDate} min={date || MIN_DATE} max={MAX_DATE} onChange={(e) => setEndDate(e.target.value)}
                className="w-full px-4 py-3 rounded-xl text-sm text-white outline-none" style={fieldStyle} />
            </div>
            <div className="sm:col-span-2">
              <label className="text-xs font-semibold mb-1.5 block" style={labelStyle}>Para *</label>
              <select value={target} onChange={(e) => setTarget(e.target.value)}
                className="w-full px-4 py-3 rounded-xl text-sm text-white outline-none" style={fieldStyle}>
                <option value="" style={{ background: "#0a1638" }}>🏫 Toda a escola</option>
                {editing?.class_id && !(turmas ?? []).some((t) => t.id === editing.class_id) && (
                  <option value={editing.class_id} style={{ background: "#0a1638" }}>👥 {editing.class_name ?? "Turma"}</option>
                )}
                {(turmas ?? []).map((t) => (
                  <option key={t.id} value={t.id} style={{ background: "#0a1638" }}>👥 {t.full_name || t.name}</option>
                ))}
              </select>
              {turmasError && <div className="mt-2"><LoadError compact what="as turmas" error={turmasError} onRetry={retryTurmas} /></div>}
            </div>
            <div className="sm:col-span-2">
              <label className="text-xs font-semibold mb-1.5 block" style={labelStyle}>Descrição (opcional)</label>
              <textarea rows={2} value={desc} onChange={(e) => setDesc(e.target.value)} placeholder="Horário, local, observações..."
                className="w-full px-4 py-3 rounded-xl text-sm text-white placeholder-white/30 outline-none resize-none" style={fieldStyle} />
            </div>
          </div>
          <div>
            <label className="text-xs font-semibold mb-2 block" style={labelStyle}>Tipo</label>
            <div className="flex gap-2 flex-wrap">
              {Object.entries(TYPE_CONFIG).map(([key, cfg]) => (
                <button key={key} type="button" onClick={() => setType(key)}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition-all duration-150"
                  style={{
                    background: type === key ? cfg.bg : "rgba(255,255,255,0.05)",
                    color: type === key ? cfg.color : "rgba(255,255,255,0.4)",
                    border: `1px solid ${type === key ? cfg.color + "40" : "rgba(255,255,255,0.08)"}`,
                  }}>
                  {cfg.icon} {cfg.label}
                </button>
              ))}
            </div>
          </div>
          {badYear && <p className="text-xs" style={{ color: "#f87171" }}>Confira o ano da data.</p>}
          {!badYear && endDate && date && endDate < date && (
            <p className="text-xs" style={{ color: "#f87171" }}>A data final não pode ser antes da data inicial.</p>
          )}
          <div className="flex gap-3">
            <button onClick={resetForm}
              className="flex-1 py-3 rounded-xl font-semibold text-sm"
              style={{ background: "rgba(255,255,255,0.06)", color: "rgba(255,255,255,0.5)" }}>
              Cancelar
            </button>
            <button onClick={saveEvent} disabled={!valid || saving}
              className="flex-1 py-3 rounded-xl font-bold text-sm transition-all duration-150"
              style={{
                background: valid && !saving ? "linear-gradient(135deg,#f0c040,#eab308)" : "rgba(255,255,255,0.06)",
                color: valid && !saving ? "#0a1638" : "rgba(255,255,255,0.25)",
                fontFamily: "'Space Grotesk',sans-serif",
              }}>
              {saving ? "Salvando..." : editing ? "💾 Salvar" : "📅 Adicionar"}
            </button>
          </div>
        </div>
      )}

      {error && (
        <div className="rounded-xl px-4 py-3 text-sm" style={{ background: "rgba(248,113,113,0.1)", color: "#f87171" }}>{error}</div>
      )}

      {!loading && !error && events.length === 0 && (
        <div className="rounded-2xl p-10 text-center" style={{ background: "rgba(255,255,255,0.03)", border: "1px dashed rgba(255,255,255,0.1)" }}>
          <p className="text-3xl mb-2">🗓</p>
          <p className="text-sm" style={{ color: "rgba(255,255,255,0.5)" }}>
            {onlyUpcoming && year === thisYear ? "Nenhum evento daqui para frente." : `Nenhum evento em ${year}.`}
          </p>
        </div>
      )}

      {/* Eventos por mês */}
      {Object.entries(grouped).map(([month, evts]) => (
        <section key={month}>
          <h2 className="text-xs font-bold uppercase tracking-widest mb-3" style={{ color: "rgba(255,255,255,0.3)" }}>
            {d12(month + "-01").toLocaleDateString("pt-BR", { month: "long", year: "numeric" })}
          </h2>
          <div className="space-y-2">
            {evts.map((e) => {
              const cfg = TYPE_CONFIG[e.event_type] ?? TYPE_CONFIG.evento;
              const isToday = e.date <= today && (e.end_date || e.date) >= today;
              return (
                <div key={e.id} className="flex items-center gap-3 px-4 py-3 rounded-xl"
                  style={{ background: cfg.bg, border: `1px solid ${isToday ? cfg.color : cfg.color + "25"}` }}>
                  <div className="w-11 h-11 rounded-xl flex flex-col items-center justify-center shrink-0"
                    style={{ background: `${cfg.color}20` }}>
                    <p className="text-sm font-bold leading-none" style={{ color: cfg.color }}>{d12(e.date).getDate()}</p>
                    <p className="leading-none mt-0.5" style={{ color: `${cfg.color}aa`, fontSize: "9px" }}>
                      {d12(e.date).toLocaleString("pt-BR", { weekday: "short" }).toUpperCase().replace(".", "")}
                    </p>
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <p className="text-sm font-semibold text-white">{e.title}</p>
                      {isToday && (
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-full" style={{ background: cfg.color, color: "#0a1638" }}>HOJE</span>
                      )}
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-full"
                        style={e.class_id
                          ? { background: "rgba(167,139,250,0.15)", color: "#a78bfa" }
                          : { background: "rgba(255,255,255,0.08)", color: "rgba(255,255,255,0.5)" }}>
                        {e.class_id ? `👥 ${e.class_name ?? "Turma"}` : "🏫 Escola toda"}
                      </span>
                    </div>
                    <p className="text-xs" style={{ color: "rgba(255,255,255,0.45)" }}>
                      {cfg.icon} {cfg.label} · {rangeLabel(e)}
                    </p>
                    {e.description && (
                      <p className="text-xs mt-1 whitespace-pre-line" style={{ color: "rgba(255,255,255,0.6)" }}>{e.description}</p>
                    )}
                  </div>
                  {e.can_delete && (
                    <button onClick={() => openEdit(e)} disabled={saving} title="Editar" aria-label={`Editar ${e.title}`}
                      className="w-7 h-7 rounded-lg flex items-center justify-center text-xs shrink-0"
                      style={{ background: "rgba(240,192,64,0.12)", color: "#f0c040" }}>
                      ✏️
                    </button>
                  )}
                  {e.can_delete && (
                    <button onClick={() => remove(e)} disabled={busyId === e.id} title="Remover"
                      className="w-7 h-7 rounded-lg flex items-center justify-center text-xs shrink-0"
                      style={{ background: "rgba(248,113,113,0.1)", color: "#f87171", opacity: busyId === e.id ? 0.5 : 1 }}>
                      🗑
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
}
