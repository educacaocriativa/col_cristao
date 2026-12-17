"use client";

import Link from "next/link";
import { ROLE_DASHBOARD } from "./_lib/auth";
import { useStoredUser } from "./_lib/useStoredUser";

export default function NotFound() {
  const { user } = useStoredUser();
  return (
    <main className="flex-1 flex flex-col items-center justify-center gap-4 p-6 text-center"
      style={{ minHeight: "100vh", background: "#0a1638" }}>
      <span className="text-6xl" aria-hidden>🛰️</span>
      <h1 className="text-2xl font-bold text-white" style={{ fontFamily: "'Space Grotesk',sans-serif" }}>
        Página não encontrada
      </h1>
      <p className="text-sm max-w-sm" style={{ color: "rgba(255,255,255,0.55)" }}>
        O endereço pode estar errado ou a página não existe mais.
      </p>
      <Link href={user ? ROLE_DASHBOARD[user.role] : "/login"} className="px-6 py-3 rounded-2xl text-sm font-bold"
        style={{ background: "linear-gradient(135deg,#f0c040,#eab308)", color: "#0a1638" }}>
        {user ? "Voltar ao início" : "Ir para o login"}
      </Link>
    </main>
  );
}
