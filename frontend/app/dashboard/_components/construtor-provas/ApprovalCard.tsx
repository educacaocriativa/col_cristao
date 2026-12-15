"use client";

import { useState } from "react";
import { construtorProvasApi } from "../../../_lib/api";
import { notify } from "../../../_lib/notify";
import { EVENT_LABEL, STATUS_LABEL, type ExamDetail } from "../../../_lib/construtorProvas";

const errMsg = (e: unknown, fb: string) => (e instanceof Error ? e.message : fb);
const when = (iso: string) => new Date(iso).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

/**
 * Aprovação da coordenação (uma etapa): rascunho → aguardando aprovação →
 * aprovada (ou devolvida, com comentário). Enquanto aguarda ou depois de
 * aprovada, a prova fica travada para edição.
 */
export default function ApprovalCard({ exam, version, dirty, save, onChanged }: {
  exam: ExamDetail;
  version: number;
  dirty: boolean;
  /** Salva e devolve a versão salva (null se não salvou). */
  save: () => Promise<number | null>;
  /** Depois de uma ação: recarrega a prova. */
  onChanged: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [returning, setReturning] = useState(false);
  const [comment, setComment] = useState("");
  const [note, setNote] = useState("");
  const st = exam.status;

  async function act(fn: () => Promise<unknown>, ok: string) {
    if (busy) return;
    setBusy(true);
    try {
      await fn();
      notify(ok, "success");
      onChanged();
    } catch (e) {
      if (!(e instanceof Error && e.message === "DEMO_READONLY")) notify(errMsg(e, "Não foi possível concluir a ação."), "error");
    } finally { setBusy(false); }
  }

  async function enviar() {
    let v = version;
    if (dirty) {
      const saved = await save(); // já avisa se não salvou
      if (saved == null) return;
      v = saved;
    }
    await act(() => construtorProvasApi.submit(exam.id, v, note.trim() || undefined), "Prova enviada para a coordenação.");
  }

  const chip = st === "approved" ? "ok" : st === "returned" ? "bad" : st === "pending" ? "warn" : "";
  const events = exam.events ?? [];

  return (
    <section className={`pei-card prv-flow ${st}`} aria-labelledby="prv-flow-t">
      <div className="pei-ch">
        <span className="b">✅</span><h2 id="prv-flow-t">Aprovação da coordenação</h2>
        <span className={`prv-chip ${chip}`} style={{ marginLeft: "auto" }}>{STATUS_LABEL[st]}</span>
      </div>
      <div className="pei-cb">
        {st === "draft" && (
          <p className="prv-flow-p">
            {exam.approval_required
              ? "Nesta unidade, a prova só pode ser impressa depois de aprovada pela coordenação. Quando terminar, envie para aprovação."
              : "A aprovação não é obrigatória nesta unidade, mas você pode enviar a prova para a coordenação conferir."}
          </p>
        )}
        {st === "returned" && (
          <div className="prv-msg err" style={{ marginBottom: 10 }}>
            <b>Devolvida{exam.status_by_name ? ` por ${exam.status_by_name}` : ""}{exam.status_at ? ` em ${when(exam.status_at)}` : ""}:</b>
            <span className="pre"> {exam.status_comment}</span>
            <br />Faça os ajustes e envie de novo.
          </div>
        )}
        {st === "pending" && (
          <p className="prv-flow-p">
            🔒 Enviada{exam.status_by_name ? ` por ${exam.status_by_name}` : ""}{exam.status_at ? ` em ${when(exam.status_at)}` : ""}. A prova fica travada para edição enquanto aguarda.
            {exam.can_approve ? " Confira as questões (e a impressão) e aprove ou devolva com um comentário." : " Para mudar algo, cancele o envio."}
          </p>
        )}
        {st === "approved" && (
          <p className="prv-flow-p">
            🔒 Aprovada{exam.status_by_name ? ` por ${exam.status_by_name}` : ""}{exam.status_at ? ` em ${when(exam.status_at)}` : ""}. Para editar, reabra a prova: ela volta para rascunho e precisa de nova aprovação.
          </p>
        )}

        {(st === "draft" || st === "returned") && exam.can_flow && (
          <div className="prv-flow-row">
            <input type="text" value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} placeholder="Recado para a coordenação (opcional)" aria-label="Recado para a coordenação" />
            <button type="button" className="pei-btn pei-btn-primary" disabled={busy} onClick={() => void enviar()}>
              {busy ? "Enviando…" : st === "returned" ? "Enviar de novo" : "Enviar para aprovação"}
            </button>
          </div>
        )}
        {st === "pending" && exam.can_approve && !returning && (
          <div className="prv-flow-row">
            <button type="button" className="pei-btn pei-btn-primary" disabled={busy}
              onClick={() => void act(() => construtorProvasApi.approve(exam.id, version), "Prova aprovada. A impressão está liberada.")}>✓ Aprovar</button>
            <button type="button" className="pei-btn" disabled={busy} onClick={() => setReturning(true)}>↩ Devolver com comentário</button>
          </div>
        )}
        {st === "pending" && exam.can_approve && returning && (
          <div className="prv-flow-ret">
            <label className="pei-fl" htmlFor="prv-ret">O que precisa mudar?</label>
            <textarea id="prv-ret" value={comment} onChange={(e) => setComment(e.target.value)} maxLength={2000} autoFocus
              placeholder="Ex.: a questão 3 tem duas alternativas corretas; troque o texto de apoio da 5." />
            <div className="prv-flow-row">
              <button type="button" className="pei-btn pei-btn-danger" disabled={busy || comment.trim().length < 3}
                onClick={() => void act(() => construtorProvasApi.sendBack(exam.id, comment.trim()), "Prova devolvida com o comentário.")}>Devolver</button>
              <button type="button" className="pei-btn" disabled={busy} onClick={() => { setReturning(false); setComment(""); }}>Cancelar</button>
            </div>
          </div>
        )}
        {st === "pending" && !exam.can_approve && exam.can_manage && (
          <div className="prv-flow-row">
            <button type="button" className="pei-btn" disabled={busy}
              onClick={() => void act(() => construtorProvasApi.cancelSubmit(exam.id), "Envio cancelado. A prova voltou para rascunho.")}>Cancelar envio</button>
          </div>
        )}
        {st === "approved" && exam.can_manage && (
          <div className="prv-flow-row">
            <button type="button" className="pei-btn" disabled={busy}
              onClick={() => {
                if (!window.confirm("Reabrir a prova para edição? Ela volta para rascunho e precisará de nova aprovação.")) return;
                void act(() => construtorProvasApi.reopen(exam.id), "Prova reaberta para edição.");
              }}>Reabrir para edição</button>
          </div>
        )}

        {events.length > 0 && (
          <details className="prv-flow-hist">
            <summary>Histórico ({events.length})</summary>
            <ul>
              {events.map((ev, i) => (
                <li key={i}>
                  <span className="prv-sub" style={{ display: "inline" }}>{when(ev.created_at)}</span> · <b>{ev.actor_name ?? "Alguém"}</b> {EVENT_LABEL[ev.action]}
                  {ev.comment ? <>: <span className="pre">“{ev.comment}”</span></> : ""}
                </li>
              ))}
            </ul>
          </details>
        )}
      </div>
    </section>
  );
}
