import { clearAllDrafts } from "./pei";

export type UserRole =
  | "super_admin"
  | "admin"
  | "pedagogico"
  | "professor"
  | "aluno"
  | "pais";

export interface AuthUser {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  schoolId?: string;
  schoolName?: string;
  /** Equipe com senha inicial/provisória: precisa trocar antes de usar o sistema. */
  mustChangePassword?: boolean;
}

export interface LoginResponse {
  token: string;
  user: AuthUser;
}

// Mapeamento de role para nomenclatura espacial
export const ROLE_LABELS: Record<UserRole, string> = {
  super_admin:  "Comandante Geral",
  admin:        "Comandante de Base",
  pedagogico:   "Navegador",
  professor:    "Piloto",
  aluno:        "Cosmonauta",
  pais:         "Controle de Missão",
};

export const ROLE_ICONS: Record<UserRole, string> = {
  super_admin: "🚀",
  admin:       "🛸",
  pedagogico:  "🧭",
  professor:   "👨‍🚀",
  aluno:       "🌟",
  pais:        "📡",
};

// Redirecionamento após login por role
export const ROLE_DASHBOARD: Record<UserRole, string> = {
  super_admin: "/dashboard/general",
  admin:       "/dashboard/comandante",
  pedagogico:  "/dashboard/navegador",
  professor:   "/dashboard/piloto",
  aluno:       "/dashboard/cosmonauta",
  pais:        "/dashboard/controle",
};

const TOKEN_KEY = "cc_mission_token";
const USER_KEY  = "cc_mission_user";

// ── Demo detection ────────────────────────────────────────────
// Usuários "demo" são criados pelos botões da tela de login (ver login/page.tsx).
// Cada perfil demo nasce com id = "demo-<role>", schoolId = "demo-school",
// e token literal "demo-token". Qualquer um desses marcadores indica sessão demo.
export function isDemoUser(user: AuthUser | null | undefined): boolean {
  if (!user) return false;
  return user.id?.startsWith("demo-") === true || user.schoolId === "demo-school";
}

export function isDemoSession(): boolean {
  if (typeof window === "undefined") return false;
  if (localStorage.getItem(TOKEN_KEY) === "demo-token") return true;
  return isDemoUser(getStoredUser());
}

// Por que a sessão caiu. Vai também na URL do login, mas se outra tela abrir no mesmo
// instante a pessoa chega ao login sem ela. Fica só nesta aba, até o próximo login.
const END_REASON_KEY = "cc_session_end_reason";

export function rememberEndReason(reason: string): void {
  try { sessionStorage.setItem(END_REASON_KEY, reason); } catch { /* sem armazenamento */ }
}

export function getEndReason(): string {
  try { return sessionStorage.getItem(END_REASON_KEY) ?? ""; } catch { return ""; }
}

export function saveSession(token: string, user: AuthUser): void {
  if (typeof window === "undefined") return;
  try { sessionStorage.removeItem(END_REASON_KEY); } catch { /* sem armazenamento */ }
  localStorage.setItem(TOKEN_KEY, token);
  localStorage.setItem(USER_KEY, JSON.stringify(user));
}

/** Troca só o token (a pessoa trocou a própria senha e continua logada). */
export function replaceToken(token: string): void {
  if (typeof window === "undefined") return;
  localStorage.setItem(TOKEN_KEY, token);
}

export function getToken(): string | null {
  if (typeof window === "undefined") return null;
  return localStorage.getItem(TOKEN_KEY);
}

export function getStoredUser(): AuthUser | null {
  if (typeof window === "undefined") return null;
  const raw = localStorage.getItem(USER_KEY);
  if (!raw) return null;
  try { return JSON.parse(raw) as AuthUser; } catch { return null; }
}

/** Atualiza só os dados do usuário guardados (mantém o token). */
export function updateStoredUser(patch: Partial<AuthUser>): void {
  const cur = getStoredUser();
  if (!cur || typeof window === "undefined") return;
  localStorage.setItem(USER_KEY, JSON.stringify({ ...cur, ...patch }));
}

/** Modo demo na tela de login: ligado em desenvolvimento ou com NEXT_PUBLIC_DEMO_MODE=1. */
export const DEMO_MODE_ENABLED =
  process.env.NEXT_PUBLIC_DEMO_MODE === "1" ||
  (process.env.NODE_ENV === "development" && process.env.NEXT_PUBLIC_DEMO_MODE !== "0");

export function clearSession(): void {
  if (typeof window === "undefined") return;
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(USER_KEY);
  clearAllDrafts(); // rascunhos do PEI (dado de saúde) não ficam para o próximo
}

// ── Impersonation ─────────────────────────────────────────────
const ORIG_TOKEN_KEY = "cc_original_token";
const ORIG_USER_KEY  = "cc_original_user";

export function startImpersonation(token: string, user: AuthUser): void {
  if (typeof window === "undefined") return;
  // Back up current super_admin session
  const curToken = getToken();
  const curUser  = getStoredUser();
  if (curToken) localStorage.setItem(ORIG_TOKEN_KEY, curToken);
  if (curUser)  localStorage.setItem(ORIG_USER_KEY, JSON.stringify(curUser));
  // Switch to impersonated session
  saveSession(token, user);
}

export function isImpersonating(): boolean {
  if (typeof window === "undefined") return false;
  return !!localStorage.getItem(ORIG_TOKEN_KEY);
}

export function getOriginalUser(): AuthUser | null {
  if (typeof window === "undefined") return null;
  const raw = localStorage.getItem(ORIG_USER_KEY);
  if (!raw) return null;
  try { return JSON.parse(raw) as AuthUser; } catch { return null; }
}

export function stopImpersonation(): void {
  if (typeof window === "undefined") return;
  const token = localStorage.getItem(ORIG_TOKEN_KEY);
  const userRaw = localStorage.getItem(ORIG_USER_KEY);
  if (token && userRaw) {
    try { saveSession(token, JSON.parse(userRaw)); } catch { /* ignore */ }
  }
  localStorage.removeItem(ORIG_TOKEN_KEY);
  localStorage.removeItem(ORIG_USER_KEY);
}

export async function loginRequest(
  email: string,
  password: string
): Promise<LoginResponse> {
  const API_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:3001";
  const res = await fetch(`${API_URL}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({ message: "Erro desconhecido." }));
    throw new Error(err.message || "Falha na autenticação.");
  }

  return res.json() as Promise<LoginResponse>;
}
