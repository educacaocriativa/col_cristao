"use client";

/** Erros técnicos (rede, resposta sem mensagem) não ajudam quem está usando. */
const isTechnical = (msg: string) => /^HTTP \d+$|failed to fetch|networkerror|load failed/i.test(msg);

/**
 * Aviso de "não carregou", para a tela não parecer vazia quando o servidor falha.
 * `what`: o que faltou ("as turmas"), quando só uma parte da tela falhou.
 * `compact`: faixa dentro da página; sem ele, ocupa o lugar do conteúdo.
 */
export default function LoadError({ error, onRetry, what, compact = false }: { error: string | null; onRetry: () => void; what?: string; compact?: boolean }) {
  const detail = error && !isTechnical(error) ? error : "Verifique a internet e tente de novo.";
  return (
    <div className={compact ? "" : "p-6"}>
      <div role="alert"
        className={`rounded-2xl px-5 flex flex-wrap items-center gap-3 ${compact ? "py-3" : "py-10 flex-col text-center"}`}
        style={{ background: "rgba(248,113,113,0.08)", border: "1px solid rgba(248,113,113,0.25)" }}>
        <div className={compact ? "flex-1 min-w-48" : ""}>
          <p className="text-sm font-semibold" style={{ color: "#f87171" }}>Não foi possível carregar{what ? ` ${what}` : ""}.</p>
          <p className="text-xs mt-1" style={{ color: "rgba(255,255,255,0.6)" }}>{detail}</p>
        </div>
        <button type="button" onClick={onRetry} className="px-4 py-2 rounded-xl text-sm font-semibold"
          style={{ background: "rgba(240,192,64,0.15)", color: "#f0c040", border: "1px solid rgba(240,192,64,0.3)" }}>
          Tentar de novo
        </button>
      </div>
    </div>
  );
}
