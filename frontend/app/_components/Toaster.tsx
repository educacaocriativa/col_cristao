"use client";

import { useEffect, useState } from "react";
import { dismiss, subscribe, type Notice } from "../_lib/notify";

const STYLE: Record<Notice["kind"], { icon: string; border: string; accent: string }> = {
  success: { icon: "✓", border: "rgba(52,211,153,0.45)", accent: "#34d399" },
  error:   { icon: "!", border: "rgba(248,113,113,0.5)",  accent: "#f87171" },
  info:    { icon: "i", border: "rgba(96,165,250,0.45)",  accent: "#60a5fa" },
};

/** Mostra os avisos de notify() no canto inferior direito. Fica no layout raiz. */
export default function Toaster() {
  const [items, setItems] = useState<Notice[]>([]);
  useEffect(() => subscribe(setItems), []);

  return (
    <div
      aria-live="polite"
      className="fixed z-[9999] bottom-4 right-4 left-4 sm:left-auto flex flex-col gap-2 items-stretch sm:items-end pointer-events-none"
    >
      {items.map((n) => {
        const s = STYLE[n.kind];
        return (
          <div
            key={n.id}
            role={n.kind === "error" ? "alert" : "status"}
            className="pointer-events-auto w-full sm:w-[380px] rounded-2xl px-4 py-3 flex gap-3 items-start shadow-2xl"
            style={{
              background: "#0d1a3a",
              border: `1px solid ${s.border}`,
              boxShadow: "0 12px 32px rgba(0,0,0,0.45)",
              animation: "cc-toast-in 160ms ease-out",
            }}
          >
            <span
              aria-hidden
              className="shrink-0 w-6 h-6 rounded-full flex items-center justify-center text-xs font-bold"
              style={{ background: `${s.accent}22`, color: s.accent }}
            >
              {s.icon}
            </span>
            <p className="flex-1 text-sm text-white leading-snug whitespace-pre-line break-words">{n.message}</p>
            <button
              type="button"
              onClick={() => dismiss(n.id)}
              aria-label="Fechar aviso"
              className="shrink-0 text-lg leading-none px-1 rounded hover:bg-white/10"
              style={{ color: "rgba(255,255,255,0.45)" }}
            >
              ×
            </button>
          </div>
        );
      })}
      <style>{`@keyframes cc-toast-in { from { opacity: 0; transform: translateY(8px); } to { opacity: 1; transform: none; } }`}</style>
    </div>
  );
}
