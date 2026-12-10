"use client";

import { useState } from "react";
import { resetPasswordApi } from "../../_lib/api";
import { notify } from "@/app/_lib/notify";

interface ResetResult { password: string; name: string; login: string | null; profileCode: string | null; mustChange: boolean }

/**
 * "Gerar nova senha" da secretaria: cria uma senha provisória e mostra para
 * repassar à pessoa. A senha antiga deixa de funcionar na hora.
 */
export default function ResetPasswordButton({
  userId, userName, variant = "icon",
}: { userId: string; userName: string; variant?: "icon" | "pill" }) {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ResetResult | null>(null);
  const [copied, setCopied] = useState(false);

  async function run() {
    if (!confirm(`Gerar uma nova senha para ${userName}? A senha atual deixa de funcionar.`)) return;
    setBusy(true);
    try {
      setResult(await resetPasswordApi.reset(userId) as ResetResult);
      setCopied(false);
    } catch (err) {
      notify(err instanceof Error ? err.message : "Erro ao gerar nova senha.");
    } finally {
      setBusy(false);
    }
  }

  async function copy() {
    if (!result) return;
    const txt = `${result.login ? `Login: ${result.login}\n` : ""}${result.profileCode ? `Código: ${result.profileCode}\n` : ""}Senha: ${result.password}`;
    try { await navigator.clipboard.writeText(txt); setCopied(true); } catch { setCopied(false); }
  }

  return (
    <>
      {variant === "icon" ? (
        <button onClick={run} disabled={busy} title="Gerar nova senha" aria-label="Gerar nova senha"
          className="w-8 h-8 rounded-lg flex items-center justify-center text-sm shrink-0 disabled:opacity-50"
          style={{ background: "rgba(52,211,153,0.1)", color: "#34d399" }}>🔑</button>
      ) : (
        <button onClick={run} disabled={busy}
          className="text-xs px-3 py-2 rounded-lg font-semibold disabled:opacity-50"
          style={{ background: "rgba(52,211,153,0.1)", color: "#34d399", border: "1px solid rgba(52,211,153,0.2)" }}>
          {busy ? "…" : "🔑 Nova senha"}
        </button>
      )}

      {result && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ background: "rgba(0,0,0,0.75)", backdropFilter: "blur(8px)" }}>
          <div className="w-full max-w-md rounded-3xl p-6 space-y-4 text-left"
            style={{ background: "#0d1a3a", border: "1px solid rgba(52,211,153,0.3)" }}>
            <h2 className="text-lg font-bold text-white" style={{ fontFamily: "'Space Grotesk',sans-serif" }}>🔑 Nova senha gerada</h2>
            <p className="text-sm" style={{ color: "rgba(255,255,255,0.65)" }}>
              Repasse para <b className="text-white">{result.name}</b>. Ela não aparece de novo.
              {result.mustChange
                ? " No próximo acesso, a pessoa vai escolher uma senha própria."
                : " A pessoa pode trocar depois em \"Trocar senha\", no menu."}
            </p>
            <div className="rounded-2xl p-4 space-y-2 font-mono text-sm" style={{ background: "rgba(255,255,255,0.05)", border: "1px solid rgba(255,255,255,0.1)" }}>
              {result.login && <p><span style={{ color: "rgba(255,255,255,0.4)" }}>Login: </span><span className="text-white">{result.login}</span></p>}
              {result.profileCode && <p><span style={{ color: "rgba(255,255,255,0.4)" }}>Código: </span><span className="text-white">{result.profileCode}</span></p>}
              <p><span style={{ color: "rgba(255,255,255,0.4)" }}>Senha: </span><span style={{ color: "#f0c040" }}>{result.password}</span></p>
            </div>
            <div className="flex gap-3">
              <button onClick={copy} className="flex-1 py-3 rounded-2xl font-semibold text-sm"
                style={{ background: "rgba(255,255,255,0.08)", color: copied ? "#34d399" : "rgba(255,255,255,0.7)" }}>
                {copied ? "✓ Copiado" : "📋 Copiar"}
              </button>
              <button onClick={() => setResult(null)} className="flex-1 py-3 rounded-2xl font-bold text-sm"
                style={{ background: "linear-gradient(135deg,#f0c040,#eab308)", color: "#0a1638" }}>
                Fechar
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
