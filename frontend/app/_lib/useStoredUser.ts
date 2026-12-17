"use client";

import { useMemo, useSyncExternalStore } from "react";
import { getStoredUser, type AuthUser } from "./auth";

const noopSubscribe = () => () => {};

/**
 * true só no navegador, depois da hidratação. No servidor (e no primeiro
 * render que hidrata o HTML) é false, então o que depende de localStorage
 * não gera diferença entre servidor e cliente.
 */
export function useHydrated(): boolean {
  return useSyncExternalStore(noopSubscribe, () => true, () => false);
}

/** Usuário logado salvo no navegador, lido uma vez após a hidratação. */
export function useStoredUser(): { user: AuthUser | null; hydrated: boolean } {
  const hydrated = useHydrated();
  const user = useMemo(() => (hydrated ? getStoredUser() : null), [hydrated]);
  return { user, hydrated };
}
