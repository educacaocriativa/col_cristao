"use client";

import { useEffect, useMemo, useState } from "react";
import { useHydrated } from "../../_lib/useStoredUser";
import { useRouter, usePathname } from "next/navigation";
import { getStoredUser, updateStoredUser, isImpersonating, getOriginalUser, stopImpersonation, isDemoSession, ROLE_DASHBOARD, type AuthUser, type UserRole } from "../../_lib/auth";
import { authApi } from "../../_lib/api";
import SidebarNav, { type NavItem } from "./SidebarNav";
import TopBar from "./TopBar";
import { getInitials, getDeepestPageTitle } from "../_lib/dashboardUtils";

interface DashboardLayoutProps {
  children: React.ReactNode;
  allowedRoles: UserRole[];
  navItems: NavItem[];
  pageTitles: Record<string, { title: string; subtitle: string }>;
  fallbackTitleKey: string;
  loadingEmoji: string;
  loadingText: string;
}

export default function DashboardLayout({
  children,
  allowedRoles,
  navItems,
  pageTitles,
  fallbackTitleKey,
  loadingEmoji,
  loadingText,
}: DashboardLayoutProps) {
  const router   = useRouter();
  const pathname = usePathname();
  // Celular: menu lateral em gaveta. Fecha ao trocar de tela e com Esc.
  const [menuOpen, setMenuOpen] = useState(false);
  const [menuPath, setMenuPath] = useState(pathname);
  if (menuPath !== pathname) { setMenuPath(pathname); setMenuOpen(false); }
  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setMenuOpen(false); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [menuOpen]);

  // Sessão lida do navegador após a hidratação e relida a cada troca de tela
  // (ex.: nome alterado no perfil). Usuário sem acesso a esta área é
  // redirecionado e não chega a ver o painel.
  const hydrated = useHydrated();
  const session = useMemo(() => {
    if (!hydrated) return null;
    void pathname;
    const stored = getStoredUser();
    let redirectTo: string | null = null;
    if (!stored) redirectTo = "/login";
    // Equipe com senha inicial/provisória troca antes de usar o sistema
    else if (stored.mustChangePassword && !isImpersonating() && !isDemoSession()) redirectTo = "/trocar-senha";
    // Logado, mas sem permissão para esta área: volta para a própria área.
    else if (!allowedRoles.includes(stored.role as UserRole)) redirectTo = ROLE_DASHBOARD[stored.role as UserRole] ?? "/login";
    return {
      redirectTo,
      user: redirectTo ? null : stored,
      impersonating: isImpersonating(),
      originalUser: getOriginalUser(),
    };
  }, [hydrated, pathname, allowedRoles]);
  const redirectTo = session?.redirectTo ?? null;
  useEffect(() => {
    if (redirectTo) router.replace(redirectTo);
  }, [redirectTo, router]);
  const user: AuthUser | null = session?.user ?? null;
  const impersonating = session?.impersonating ?? false;
  const originalUser = session?.originalUser ?? null;

  // Confere no servidor se a sessão ainda vale (ex.: unidade desativada com o
  // usuário logado). Telas com dados fixos não consultam a API, então sem isso
  // o usuário só seria desconectado ao abrir uma tela que consulte. Se a unidade
  // estiver inativa, o apiFetch encerra a sessão; outros erros são ignorados.
  const sessionReady = user !== null;
  useEffect(() => {
    if (!sessionReady || isDemoSession()) return;
    const check = () => {
      authApi.me()
        .then((me) => {
          // Senha resetada pela secretaria com o usuário logado
          if ((me as { must_change_password?: boolean })?.must_change_password && !isImpersonating()) {
            updateStoredUser({ mustChangePassword: true });
            router.replace("/trocar-senha");
          }
        })
        .catch(() => {});
    };
    check();
    const interval = window.setInterval(check, 60_000);
    const onVisible = () => { if (document.visibilityState === "visible") check(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [sessionReady, pathname, router]);

  function handleStopImpersonation() {
    stopImpersonation();
    // After stop, stored user is restored — navigate to super_admin dashboard
    router.push(ROLE_DASHBOARD["super_admin"]);
  }

  if (!user) {
    return (
      <div
        className="min-h-screen flex items-center justify-center"
        style={{ background: "linear-gradient(135deg, #0a1638 0%, #1b3a8f 100%)" }}
      >
        <div className="flex flex-col items-center gap-4">
          <div className="text-5xl animate-bounce">{loadingEmoji}</div>
          <p className="text-sm" style={{ color: "rgba(255,255,255,0.5)" }}>{loadingText}</p>
        </div>
      </div>
    );
  }

  const pageInfo = getDeepestPageTitle(pathname, pageTitles, fallbackTitleKey);

  return (
    <div className="flex h-screen overflow-hidden" style={{ background: "#060f2b" }}>
      <SidebarNav
        items={navItems}
        role={user.role as UserRole}
        userName={user.name}
        schoolName={user.schoolName}
        avatarInitials={getInitials(user.name)}
        mobileOpen={menuOpen}
        onClose={() => setMenuOpen(false)}
      />
      <div className="flex flex-col flex-1 min-w-0 overflow-hidden">
        {impersonating && (
          <div className="flex items-center justify-between px-4 py-2 shrink-0"
            style={{ background: "rgba(248,113,113,0.15)", borderBottom: "1px solid rgba(248,113,113,0.3)" }}>
            <p className="text-xs" style={{ color: "#fca5a5" }}>
              👤 Acessando como <strong>{user?.name}</strong> — {originalUser?.name} (Super Admin) está observando
            </p>
            <button
              onClick={handleStopImpersonation}
              className="text-xs font-bold px-3 py-1 rounded-lg"
              style={{ background: "rgba(240,192,64,0.15)", color: "#f0c040", border: "1px solid rgba(240,192,64,0.3)" }}>
              ← Voltar ao Super Admin
            </button>
          </div>
        )}
        <TopBar
          title={pageInfo.title}
          subtitle={pageInfo.subtitle}
          userId={user.id}
          comunicadosHref={navItems.find((i) => i.href.endsWith("/comunicados"))?.href}
          onMenuClick={() => setMenuOpen(true)}
          menuOpen={menuOpen}
        />
        <main
          className="flex-1 overflow-y-auto"
          style={{ background: "linear-gradient(180deg, #080e28 0%, #060f2b 100%)" }}
        >
          {children}
        </main>
      </div>
    </div>
  );
}
