"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { clearSession, ROLE_LABELS, type UserRole } from "../../_lib/auth";
import { useRouter } from "next/navigation";

export interface NavItem {
  href: string;
  label: string;
  icon: string;
  badge?: number;
}

interface SidebarNavProps {
  items: NavItem[];
  role: UserRole;
  userName: string;
  schoolName?: string;
  avatarInitials: string;
  /** Celular: a gaveta está aberta? (no computador o menu fica sempre visível) */
  mobileOpen?: boolean;
  onClose?: () => void;
}

export default function SidebarNav({
  items,
  role,
  userName,
  schoolName,
  avatarInitials,
  mobileOpen = false,
  onClose,
}: SidebarNavProps) {
  const pathname = usePathname();
  const router = useRouter();

  // Só um item fica destacado: o de endereço mais específico que combina com a tela
  // (senão o item inicial, ex. /dashboard/piloto, ficaria aceso em todas as telas).
  const activeHref = items
    .filter((item) => pathname === item.href || pathname.startsWith(item.href + "/"))
    .reduce<string | null>((best, item) => (!best || item.href.length > best.length ? item.href : best), null);

  function handleLogout() {
    clearSession();
    router.push("/login");
  }

  return (
    <>
    {/* Fundo escuro atrás da gaveta (só no celular) */}
    {mobileOpen && (
      <div className="md:hidden fixed inset-0 z-[60] bg-black/60" onClick={onClose} aria-hidden />
    )}
    <aside
      id="menu-principal"
      aria-label="Menu principal"
      className={`flex flex-col h-full w-64 max-w-[85vw] shrink-0 fixed inset-y-0 left-0 z-[70] transition-transform duration-200 md:static md:z-auto md:translate-x-0 ${mobileOpen ? "translate-x-0" : "-translate-x-full"}`}
      style={{
        background: "linear-gradient(180deg, #0a1638 0%, #0d1f4a 100%)",
        borderRight: "1px solid rgba(240,192,64,0.12)",
      }}
    >
      {/* Logo / escola */}
      <div
        className="flex items-center gap-3 px-5 py-5"
        style={{ borderBottom: "1px solid rgba(240,192,64,0.1)" }}
      >
        {/* Escudo mini */}
        <div
          className="w-9 h-9 rounded-lg flex items-center justify-center font-bold text-lg shrink-0"
          style={{ background: "linear-gradient(135deg, #f0c040, #eab308)", color: "#0a1638" }}
        >
          C
        </div>
        <div className="overflow-hidden">
          <p className="text-xs font-bold truncate" style={{ color: "#f0c040" }}>
            Colégio Cristão
          </p>
          {schoolName && (
            <p className="text-xs truncate" style={{ color: "rgba(255,255,255,0.4)" }}>
              {schoolName}
            </p>
          )}
        </div>
      </div>

      {/* Avatar + perfil */}
      <div className="px-5 py-4" style={{ borderBottom: "1px solid rgba(240,192,64,0.08)" }}>
        <div className="flex items-center gap-3">
          <div
            className="w-10 h-10 rounded-full flex items-center justify-center font-bold text-sm shrink-0"
            style={{ background: "rgba(240,192,64,0.15)", border: "2px solid rgba(240,192,64,0.4)", color: "#f0c040" }}
          >
            {avatarInitials}
          </div>
          <div className="overflow-hidden">
            <p className="text-sm font-semibold truncate text-white">{userName}</p>
            <p className="text-xs" style={{ color: "rgba(240,192,64,0.7)" }}>
              {ROLE_LABELS[role]}
            </p>
          </div>
        </div>
      </div>

      {/* Navigation */}
      <nav className="flex-1 px-3 py-4 space-y-0.5 overflow-y-auto">
        {items.map((item) => {
          const isActive = item.href === activeHref;
          return (
            <Link
              key={item.href}
              href={item.href}
              onClick={onClose}
              className="flex items-center gap-3 px-3 py-2.5 rounded-xl transition-all duration-150 group relative"
              style={{
                background: isActive ? "rgba(240,192,64,0.12)" : "transparent",
                color: isActive ? "#f0c040" : "rgba(255,255,255,0.6)",
              }}
            >
              {/* Active indicator */}
              {isActive && (
                <span
                  className="absolute left-0 top-1/2 -translate-y-1/2 w-0.5 h-5 rounded-r-full"
                  style={{ background: "#f0c040" }}
                />
              )}
              <span className="text-lg leading-none">{item.icon}</span>
              <span className="text-sm font-medium flex-1">{item.label}</span>
              {item.badge !== undefined && item.badge > 0 && (
                <span
                  className="text-xs font-bold px-1.5 py-0.5 rounded-full min-w-[20px] text-center"
                  style={{ background: "#f0c040", color: "#0a1638" }}
                >
                  {item.badge > 99 ? "99+" : item.badge}
                </span>
              )}
            </Link>
          );
        })}
      </nav>

      {/* Conta + Logout */}
      <div className="px-3 pb-5" style={{ borderTop: "1px solid rgba(240,192,64,0.08)" }}>
        <Link href="/trocar-senha" onClick={onClose}
          className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl transition-colors duration-150 mt-3 hover:bg-white/5"
          style={{ color: "rgba(255,255,255,0.45)" }}>
          <span className="text-lg">🔒</span>
          <span className="text-sm font-medium">Trocar senha</span>
        </Link>
        <button
          onClick={handleLogout}
          className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl transition-all duration-150 mt-1"
          style={{ color: "rgba(255,255,255,0.35)" }}
          onMouseEnter={(e) => {
            e.currentTarget.style.background = "rgba(239,68,68,0.1)";
            e.currentTarget.style.color = "#fca5a5";
          }}
          onMouseLeave={(e) => {
            e.currentTarget.style.background = "transparent";
            e.currentTarget.style.color = "rgba(255,255,255,0.35)";
          }}
        >
          <span className="text-lg">🚪</span>
          <span className="text-sm font-medium">Encerrar Missão</span>
        </button>
      </div>
    </aside>
    </>
  );
}
