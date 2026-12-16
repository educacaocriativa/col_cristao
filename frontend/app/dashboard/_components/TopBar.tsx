"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { comunicadosApi } from "../../_lib/api";

interface TopBarProps {
  title: string;
  subtitle?: string;
  /** Usuário logado: guarda, por pessoa, até quando os comunicados já foram vistos */
  userId?: string;
  /** Tela de Comunicados do perfil (link "Ver todos"); sem ela, o sino só lista */
  comunicadosHref?: string;
  /** Celular: abre o menu lateral (gaveta) */
  onMenuClick?: () => void;
  menuOpen?: boolean;
}

interface Comunicado {
  id: string;
  title: string;
  priority?: string;
  published_at?: string;
  class_name?: string | null;
}

const seenKey = (userId: string) => `cc_comunicados_vistos_${userId}`;

function readSeen(userId?: string): number {
  if (!userId) return 0;
  try { return Number(localStorage.getItem(seenKey(userId))) || 0; } catch { return 0; }
}

function timeAgo(iso?: string): string {
  if (!iso) return "";
  const ms = Date.now() - new Date(iso).getTime();
  const min = Math.floor(ms / 60_000);
  if (min < 1) return "agora";
  if (min < 60) return `há ${min} min`;
  const h = Math.floor(min / 60);
  if (h < 24) return `há ${h} hora${h > 1 ? "s" : ""}`;
  const d = Math.floor(h / 24);
  if (d < 7) return `há ${d} dia${d > 1 ? "s" : ""}`;
  return new Date(iso).toLocaleDateString("pt-BR");
}

export default function TopBar({ title, subtitle, userId, comunicadosHref, onMenuClick, menuOpen = false }: TopBarProps) {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<Comunicado[] | null>(null);
  const [failed, setFailed] = useState(false);
  // Só é montado depois do login (no navegador), então dá para ler o armazenamento já aqui
  const [seenAt, setSeenAt] = useState(() => readSeen(userId));
  const boxRef = useRef<HTMLDivElement>(null);

  const load = useCallback(() => {
    comunicadosApi.list()
      .then((rows) => {
        const list = (Array.isArray(rows) ? rows : []) as Comunicado[];
        // Mais recentes primeiro (a API ordena por prioridade)
        list.sort((a, b) => new Date(b.published_at ?? 0).getTime() - new Date(a.published_at ?? 0).getTime());
        setItems(list);
        setFailed(false);
      })
      .catch(() => setFailed(true)); // mantém a lista anterior, se houver
  }, []);

  // Carrega ao abrir a tela e a cada 2 minutos
  useEffect(() => {
    load();
    const t = window.setInterval(load, 120_000);
    return () => window.clearInterval(t);
  }, [load]);

  // Fecha ao clicar fora ou com Esc
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => { if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("mousedown", onDown); document.removeEventListener("keydown", onKey); };
  }, [open]);

  const unread = (items ?? []).filter((c) => new Date(c.published_at ?? 0).getTime() > seenAt).length;

  function toggle() {
    const next = !open;
    setOpen(next);
    if (next) {
      load();
      // Abriu o sino: tudo o que está aí conta como visto
      const now = Date.now();
      setSeenAt(now);
      if (userId) { try { localStorage.setItem(seenKey(userId), String(now)); } catch { /* sem armazenamento */ } }
    }
  }

  return (
    <header
      className="flex items-center justify-between gap-3 px-4 md:px-6 py-3 md:py-4 shrink-0 relative"
      style={{
        background: "rgba(10,22,56,0.8)",
        backdropFilter: "blur(12px)",
        borderBottom: "1px solid rgba(240,192,64,0.08)",
        zIndex: 40,
      }}
    >
      {/* Menu (só no celular) */}
      {onMenuClick && (
        <button
          onClick={onMenuClick}
          className="md:hidden w-10 h-10 -ml-1 rounded-xl flex items-center justify-center text-xl shrink-0"
          style={{ background: "rgba(255,255,255,0.06)", color: "#f0c040" }}
          aria-label="Abrir menu"
          aria-expanded={menuOpen}
          aria-controls="menu-principal"
        >
          ☰
        </button>
      )}

      {/* Title */}
      <div className="min-w-0 flex-1">
        <h1
          className="text-base md:text-lg font-bold truncate"
          style={{ color: "#ffffff", fontFamily: "'Space Grotesk', sans-serif" }}
        >
          {title}
        </h1>
        {subtitle && (
          <p className="text-xs mt-0.5 truncate" style={{ color: "rgba(255,255,255,0.4)" }}>
            {subtitle}
          </p>
        )}
      </div>

      {/* Comunicados */}
      <div className="relative shrink-0" ref={boxRef}>
        <button
          onClick={toggle}
          className="w-9 h-9 rounded-xl flex items-center justify-center transition-colors duration-150 relative hover:bg-white/10"
          style={{ background: "rgba(255,255,255,0.05)", color: "rgba(255,255,255,0.6)" }}
          aria-label={unread > 0 ? `Comunicados: ${unread} novo${unread > 1 ? "s" : ""}` : "Comunicados"}
          aria-expanded={open}
        >
          🔔
          {unread > 0 && (
            <span
              className="absolute -top-1 -right-1 min-w-4 h-4 px-1 rounded-full flex items-center justify-center font-bold"
              style={{ background: "#f0c040", color: "#0a1638", fontSize: "9px" }}
            >
              {unread > 9 ? "9+" : unread}
            </span>
          )}
        </button>

        {open && (
          <div
            className="absolute right-0 top-11 w-[min(20rem,calc(100vw-2rem))] rounded-2xl z-50 overflow-hidden"
            style={{ background: "#0d1f4a", border: "1px solid rgba(240,192,64,0.2)", boxShadow: "0 16px 48px rgba(0,0,0,0.5)" }}
          >
            <div className="px-4 py-3" style={{ borderBottom: "1px solid rgba(240,192,64,0.1)" }}>
              <p className="text-sm font-semibold" style={{ color: "#f0c040" }}>Comunicados</p>
            </div>

            {items === null && failed ? (
              <div role="alert" className="px-4 py-5 text-xs text-center" style={{ color: "#f87171" }}>
                <p>Não foi possível carregar os comunicados.</p>
                <button type="button" onClick={load} className="mt-2 px-3 py-1.5 rounded-lg font-semibold"
                  style={{ color: "#f0c040", background: "rgba(240,192,64,0.08)" }}>
                  Tentar de novo
                </button>
              </div>
            ) : items === null ? (
              <p className="px-4 py-5 text-xs text-center" style={{ color: "rgba(255,255,255,0.45)" }}>Carregando…</p>
            ) : items.length === 0 ? (
              <p className="px-4 py-5 text-xs text-center" style={{ color: "rgba(255,255,255,0.45)" }}>Nenhum comunicado no momento.</p>
            ) : (
              <ul className="max-h-80 overflow-y-auto">
                {items.slice(0, 6).map((c) => {
                  const Row = (
                    <div className="flex gap-3 px-4 py-3 hover:bg-white/5" style={{ borderBottom: "1px solid rgba(255,255,255,0.05)" }}>
                      <span className="text-base shrink-0 mt-0.5" aria-hidden>{c.priority === "urgente" ? "🚨" : "📢"}</span>
                      <div className="min-w-0">
                        <p className="text-xs text-white break-words">{c.title}</p>
                        <p className="text-xs mt-1" style={{ color: "rgba(255,255,255,0.4)" }}>
                          {timeAgo(c.published_at)}{c.class_name ? ` · ${c.class_name}` : ""}
                        </p>
                      </div>
                    </div>
                  );
                  return (
                    <li key={c.id}>
                      {comunicadosHref ? <Link href={comunicadosHref} onClick={() => setOpen(false)}>{Row}</Link> : Row}
                    </li>
                  );
                })}
              </ul>
            )}

            {comunicadosHref && (
              <div className="px-4 py-2.5">
                <Link href={comunicadosHref} onClick={() => setOpen(false)}
                  className="block w-full text-center text-xs font-medium py-2 rounded-lg"
                  style={{ color: "#f0c040", background: "rgba(240,192,64,0.08)" }}>
                  Ver todos os comunicados
                </Link>
              </div>
            )}
          </div>
        )}
      </div>
    </header>
  );
}
