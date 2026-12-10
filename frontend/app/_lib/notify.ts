/**
 * Avisos na tela (substituem o alert() do navegador).
 *
 *   notify("Turma salva.")                 → tipo deduzido do texto
 *   notify("Erro ao salvar.", "error")     → tipo explícito
 *
 * Os avisos aparecem no canto da tela (componente <Toaster/>, no layout raiz)
 * e somem sozinhos; erros ficam mais tempo.
 */
export type NotifyKind = "success" | "error" | "info";

export interface Notice {
  id: number;
  message: string;
  kind: NotifyKind;
}

type Listener = (notices: Notice[]) => void;

let notices: Notice[] = [];
let nextId = 1;
const listeners = new Set<Listener>();
const timers = new Map<number, ReturnType<typeof setTimeout>>();

const emit = () => listeners.forEach((l) => l(notices));

const ERROR_RE = /\berro\b|não (foi possível|é possível|dá|pode)|falh|inválid|muito grande|preencha|precisa|vazio|nenhum[a]? .*(válid|encontrad)|negad|sem permissão|demonstração/i;
const SUCCESS_RE = /sucesso|salv[oa]s?\b|copiad|criad|atualizad|removid|enviad|publicad|✅/i;

function guessKind(message: string): NotifyKind {
  if (ERROR_RE.test(message)) return "error";
  if (SUCCESS_RE.test(message)) return "success";
  return "info";
}

export function dismiss(id: number) {
  const t = timers.get(id);
  if (t) clearTimeout(t);
  timers.delete(id);
  notices = notices.filter((n) => n.id !== id);
  emit();
}

export function notify(message: unknown, kind?: NotifyKind, opts?: { sticky?: boolean }): void {
  const text = String(message ?? "").trim();
  if (!text) return;
  if (typeof window === "undefined") return;

  const k = kind ?? guessKind(text);
  // Mesmo aviso já na tela: não empilha repetido
  const same = notices.find((n) => n.message === text && n.kind === k);
  if (same) dismiss(same.id);

  const id = nextId++;
  notices = [...notices, { id, message: text, kind: k }].slice(-4);
  emit();

  // sticky: fica até a pessoa fechar (ex.: dados de acesso para copiar)
  if (opts?.sticky) return;
  // Tempo de leitura: mínimo 4s (erros 6s), +1s a cada 60 caracteres, até 15s
  const base = k === "error" ? 6000 : 4000;
  const ms = Math.min(15000, base + Math.floor(text.length / 60) * 1000);
  timers.set(id, setTimeout(() => dismiss(id), ms));
}

export function subscribe(listener: Listener): () => void {
  listeners.add(listener);
  listener(notices);
  return () => { listeners.delete(listener); };
}
