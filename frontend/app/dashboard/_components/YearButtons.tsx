"use client";

/** Botões de ano letivo. Só aparecem quando há mais de um ano, ou quando o único não é o atual. */
export default function YearButtons({ years, shown, onPick }: {
  years: number[]; shown: number | null; onPick: (year: number) => void;
}) {
  if (!years.length || (years.length === 1 && years[0] === new Date().getFullYear())) return null;
  return (
    <div className="flex items-center gap-2 flex-wrap" role="group" aria-label="Ano letivo">
      <span className="text-xs font-semibold" style={{ color: "rgba(255,255,255,0.5)" }}>Ano letivo</span>
      {years.map((y) => {
        const on = y === shown;
        return (
          <button key={y} type="button" onClick={() => onPick(y)} aria-pressed={on}
            className="px-3 py-1.5 rounded-xl text-xs font-semibold"
            style={{
              background: on ? "rgba(240,192,64,0.15)" : "rgba(255,255,255,0.04)",
              border: `1px solid ${on ? "rgba(240,192,64,0.4)" : "rgba(255,255,255,0.07)"}`,
              color: on ? "#f0c040" : "rgba(255,255,255,0.5)",
            }}>
            {y}
          </button>
        );
      })}
    </div>
  );
}
