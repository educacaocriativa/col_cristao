"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import StarField from "../_components/StarField";
import { authApi } from "../_lib/api";
import {
  clearSession, getStoredUser, isDemoUser, isImpersonating, updateStoredUser,
  ROLE_DASHBOARD, type AuthUser, type UserRole,
} from "../_lib/auth";

/** Mesma regra do backend (utils/passwords.ts). */
function passwordProblem(pw: string): string | null {
  if (pw.length < 8) return "Pelo menos 8 caracteres";
  if (!/[A-Za-zÀ-ÿ]/.test(pw) || !/\d/.test(pw)) return "Precisa ter letras e números";
  return null;
}

const inputStyle = { background: "rgba(255,255,255,0.07)", border: "1px solid rgba(255,255,255,0.12)" };

export default function TrocarSenhaPage() {
  const router = useRouter();
  const [user, setUser] = useState<AuthUser | null>(null);
  const [ready, setReady] = useState(false);
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [show, setShow] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  useEffect(() => {
    const u = getStoredUser();
    if (!u) { router.replace("/login"); return; }
    setUser(u);
    setReady(true);
  }, [router]);

  if (!ready || !user) return null;

  const forced = !!user.mustChangePassword;
  const blocked = isDemoUser(user) || isImpersonating();
  const problem = next ? passwordProblem(next) : null;
  const mismatch = confirm.length > 0 && confirm !== next;
  const canSave = !!current && !!next && !problem && confirm === next && !saving && !blocked;
  const home = ROLE_DASHBOARD[user.role as UserRole];

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!canSave) return;
    setSaving(true);
    setError(null);
    try {
      await authApi.changePassword(current, next);
      updateStoredUser({ mustChangePassword: false });
      setDone(true);
      setTimeout(() => router.replace(home), 1500);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Não foi possível trocar a senha.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="relative min-h-screen flex items-center justify-center overflow-hidden py-8"
      style={{ background: "linear-gradient(135deg, #0a1638 0%, #1b3a8f 55%, #102257 100%)" }}>
      <StarField count={60} />
      <div className="relative z-10 w-full max-w-md mx-4 rounded-3xl p-8 space-y-5"
        style={{ background: "rgba(255,255,255,0.06)", backdropFilter: "blur(24px)", border: "1px solid rgba(240,192,64,0.2)" }}>
        <div className="text-center">
          <p className="text-4xl mb-2">🔒</p>
          <h1 className="text-2xl font-bold" style={{ fontFamily: "'Space Grotesk', sans-serif", color: "#f0c040" }}>Trocar senha</h1>
          <p className="text-sm mt-1" style={{ color: "rgba(255,255,255,0.6)" }}>{user.name}</p>
        </div>

        {forced && !done && (
          <div className="px-4 py-3 rounded-xl text-sm" style={{ background: "rgba(240,192,64,0.08)", border: "1px solid rgba(240,192,64,0.25)", color: "rgba(255,255,255,0.8)" }}>
            Você está usando uma <b>senha inicial ou provisória</b>. Por segurança, escolha uma senha nova para continuar.
          </div>
        )}

        {blocked ? (
          <p className="text-sm text-center" style={{ color: "rgba(255,255,255,0.6)" }}>
            {isImpersonating() ? "Ao acessar como outro usuário não é possível trocar a senha dele." : "No modo demonstração não é possível trocar a senha."}
          </p>
        ) : done ? (
          <p className="text-center font-semibold" style={{ color: "#34d399" }}>✅ Senha alterada! Entrando…</p>
        ) : (
          <form onSubmit={submit} className="space-y-3">
            <div>
              <label className="text-xs font-semibold mb-1.5 block" style={{ color: "rgba(255,255,255,0.55)" }}>Senha atual</label>
              <input type={show ? "text" : "password"} value={current} onChange={(e) => setCurrent(e.target.value)} autoComplete="current-password"
                className="w-full px-4 py-3 rounded-xl text-sm text-white outline-none" style={inputStyle} />
            </div>
            <div>
              <label className="text-xs font-semibold mb-1.5 block" style={{ color: "rgba(255,255,255,0.55)" }}>Nova senha</label>
              <input type={show ? "text" : "password"} value={next} onChange={(e) => setNext(e.target.value)} autoComplete="new-password"
                className="w-full px-4 py-3 rounded-xl text-sm text-white outline-none" style={inputStyle} />
              <p className="text-[11px] mt-1" style={{ color: problem ? "#fbbf24" : next ? "#34d399" : "rgba(255,255,255,0.4)" }}>
                {problem ?? (next ? "✓ Senha válida" : "Mínimo de 8 caracteres, com letras e números")}
              </p>
            </div>
            <div>
              <label className="text-xs font-semibold mb-1.5 block" style={{ color: "rgba(255,255,255,0.55)" }}>Repita a nova senha</label>
              <input type={show ? "text" : "password"} value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="new-password"
                className="w-full px-4 py-3 rounded-xl text-sm text-white outline-none" style={inputStyle} />
              {mismatch && <p className="text-[11px] mt-1" style={{ color: "#f87171" }}>As senhas não são iguais</p>}
            </div>
            <label className="flex items-center gap-2 text-xs cursor-pointer" style={{ color: "rgba(255,255,255,0.55)" }}>
              <input type="checkbox" checked={show} onChange={(e) => setShow(e.target.checked)} /> Mostrar senhas
            </label>

            {error && <p className="text-sm px-3 py-2 rounded-lg" style={{ background: "rgba(248,113,113,0.12)", color: "#f87171" }}>{error}</p>}

            <button type="submit" disabled={!canSave}
              className="w-full py-3.5 rounded-2xl font-bold text-sm disabled:opacity-50"
              style={{ background: "linear-gradient(135deg,#f0c040,#eab308)", color: "#0a1638", fontFamily: "'Space Grotesk',sans-serif" }}>
              {saving ? "Salvando…" : "Salvar nova senha"}
            </button>
          </form>
        )}

        <div className="text-center">
          {forced && !done ? (
            <button onClick={() => { clearSession(); router.replace("/login"); }} className="text-xs underline" style={{ color: "rgba(255,255,255,0.45)" }}>
              Sair
            </button>
          ) : !done && (
            <button onClick={() => router.push(home)} className="text-xs underline" style={{ color: "rgba(255,255,255,0.45)" }}>
              ← Voltar
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
