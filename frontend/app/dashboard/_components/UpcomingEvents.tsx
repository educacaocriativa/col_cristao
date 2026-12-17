"use client";

import { useState } from "react";
import { calendarApi } from "../../_lib/api";
import { useQuery } from "../../_lib/useQuery";
import LoadError from "./LoadError";

interface Evento {
  id: string; title: string; description: string | null; event_type: string;
  date: string; end_date: string; class_name: string | null;
}

const ICON: Record<string, string> = {
  prova: "📋", atividade: "📝", feriado: "🏖", evento: "🎉", reuniao: "👥", aula: "📚", recesso: "🌙", outro: "📌",
};
const FIRST = 4;
const card = { background: "rgba(255,255,255,0.03)", border: "1px solid rgba(255,255,255,0.08)" };
const d12 = (iso: string) => new Date(iso + "T12:00:00");
const short = (iso: string) => d12(iso).toLocaleDateString("pt-BR", { day: "2-digit", month: "short" }).replace(".", "");

/**
 * "Próximos eventos" do Calendário Escolar na página inicial de professor, aluno e
 * responsável. O servidor só devolve os da escola toda e os das turmas de quem pede.
 * `wide`: ocupa a largura da página (duas colunas).
 */
export default function UpcomingEvents({ wide = false }: { wide?: boolean }) {
  const today = new Date().toLocaleDateString("sv-SE");
  const { data, error, loading, refetch } = useQuery<Evento[]>(
    () => calendarApi.list({ from: today }) as Promise<Evento[]>, [today]);
  const [all, setAll] = useState(false);
  const events = data ?? [];

  return (
    <section aria-label="Próximos eventos">
      <div className="flex items-center justify-between mb-3">
        <h3 className="text-sm font-bold text-white">🗓 Próximos eventos</h3>
        {events.length > FIRST && (
          <button type="button" onClick={() => setAll((v) => !v)} className="text-xs" style={{ color: "#f0c040" }}>
            {all ? "Ver menos" : `Ver todos (${events.length})`}
          </button>
        )}
      </div>
      {error ? <LoadError compact what="os eventos" error={error} onRetry={refetch} />
        : !events.length ? (
          <div className="rounded-2xl px-5 py-4 text-center text-xs" style={{ ...card, color: "rgba(255,255,255,0.4)" }}>
            {loading ? "Carregando..." : "Nenhum evento agendado."}
          </div>
        ) : (
          <div className={wide ? "grid grid-cols-1 lg:grid-cols-2 gap-2" : "space-y-2"}>
            {(all ? events : events.slice(0, FIRST)).map((e) => (
              <div key={e.id} className="flex items-start gap-3 px-4 py-3 rounded-xl" style={card}>
                <div className="w-10 h-10 rounded-xl flex flex-col items-center justify-center shrink-0" style={{ background: "rgba(240,192,64,0.1)" }}>
                  <p className="text-sm font-bold leading-none" style={{ color: "#f0c040" }}>{d12(e.date).getDate()}</p>
                  <p className="leading-none mt-0.5" style={{ color: "rgba(240,192,64,0.6)", fontSize: "9px" }}>
                    {d12(e.date).toLocaleString("pt-BR", { month: "short" }).toUpperCase().replace(".", "")}
                  </p>
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-white break-words">{ICON[e.event_type] ?? "📌"} {e.title}</p>
                  <p className="text-[11px]" style={{ color: "rgba(255,255,255,0.45)" }}>
                    {e.date <= today ? "Hoje · " : ""}{e.end_date !== e.date ? `${short(e.date)} até ${short(e.end_date)} · ` : ""}{e.class_name ?? "Escola toda"}
                  </p>
                  {e.description && <p className="text-xs mt-1 whitespace-pre-line break-words" style={{ color: "rgba(255,255,255,0.6)" }}>{e.description}</p>}
                </div>
              </div>
            ))}
          </div>
        )}
    </section>
  );
}
