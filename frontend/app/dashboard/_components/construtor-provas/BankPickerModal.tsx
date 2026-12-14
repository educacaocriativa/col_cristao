"use client";

import { useEffect, useState } from "react";
import { bancoQuestoesApi } from "../../../_lib/api";
import type { BankItem, ExamOptions, ExamQuestion } from "../../../_lib/construtorProvas";
import { BankFilterBar, BankGroupsHint, useBank, usesLabel, type Filters } from "./bankShared";
import { QuestionMeta, QuestionSummary } from "./QuestionPreview";

/** "Banco da escola" dentro do editor: escolher questões do banco e copiar para a prova. */
export default function BankPickerModal({
  options, subjectId, gradeId, room, onInsert, onClose,
}: {
  options: ExamOptions;
  subjectId: string;
  gradeId: string;
  room: number;
  onInsert: (qs: ExamQuestion[]) => void;
  onClose: () => void;
}) {
  const [f, setF] = useState<Filters>({ q: "", subject_id: subjectId, grade_level_id: gradeId, kind: "", bncc: "", mine: false });
  const { items, total, all, groups, error, loading, more } = useBank(f, 0);
  const [picked, setPicked] = useState<Map<string, BankItem>>(new Map());
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  function toggle(it: BankItem) {
    if (!picked.has(it.id) && picked.size >= room) { setErr(`A prova só tem espaço para mais ${room} questão(ões).`); return; }
    setErr(null);
    setPicked((m) => {
      const n = new Map(m);
      if (n.has(it.id)) n.delete(it.id); else n.set(it.id, it);
      return n;
    });
  }

  function inserir() {
    const list = [...picked.values()];
    if (!list.length) { setErr("Selecione ao menos uma questão para inserir."); return; }
    onInsert(list.map((it) => it.question));
    bancoQuestoesApi.used(list.map((it) => it.id)).catch(() => { /* só a contagem de usos */ });
  }

  return (
    <div className="pei-ovl" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="pei-mdl prv-xwide" role="dialog" aria-modal="true" aria-labelledby="prv-bk-t">
        <div className="pei-mh">
          <div>
            <p className="kk">📚 Banco da escola</p>
            <h2 id="prv-bk-t">Inserir questões do banco</h2>
            <p>A questão é copiada — editá-la na prova não altera o banco.</p>
          </div>
          <button type="button" className="x" onClick={onClose} aria-label="Fechar">×</button>
        </div>
        <div className="pei-mb">
          <BankFilterBar f={f} set={(p) => setF((x) => ({ ...x, ...p }))} options={options} />
          {error ? <p className="pei-err">{error}</p>
            : loading && !items.length ? <><div className="pei-skel" /><div className="pei-skel" /></>
            : !items.length ? (
              <div className="prv-empty">
                {all === 0
                  ? <>O banco da escola ainda está vazio. Para guardar uma questão nele, clique na ⭐ da questão no editor da prova ou use &quot;+ Nova questão&quot; na página Banco de questões.</>
                  : <>Nenhuma questão com esses filtros. O banco tem {all} quest{all === 1 ? "ão" : "ões"} — mude o componente ou o ano (ou escolha &quot;Todos&quot;) para ver as outras.</>}
                <BankGroupsHint groups={groups} options={options} set={(p) => setF((x) => ({ ...x, ...p }))} />
              </div>
            ) : (
              <div className="prv-list">
                <p className="pei-hint2" style={{ marginTop: 0 }}>{total} quest{total === 1 ? "ão" : "ões"} no banco com esses filtros</p>
                {items.map((it) => (
                  <label key={it.id} className="prv-pick">
                    <input type="checkbox" checked={picked.has(it.id)} onChange={() => toggle(it)} aria-label={`Selecionar: ${it.question.prompt.slice(0, 60)}`} />
                    <div className="prv-qb">
                      <QuestionMeta q={it.question} warnings={false} />
                      <p className="prv-qp">{it.question.prompt}</p>
                      <QuestionSummary q={it.question} />
                      <p className="prv-qx">{it.subject_name} · {it.grade_name} · {it.creator_name ?? "—"} · {usesLabel(it.usage_count)}</p>
                    </div>
                  </label>
                ))}
                {more && <button type="button" className="pei-btn" style={{ alignSelf: "center" }} onClick={more}>Carregar mais</button>}
                {loading && items.length > 0 && <div className="pei-skel" />}
              </div>
            )}
          {err && <p className="pei-err" role="alert">{err}</p>}
        </div>
        <div className="pei-mf">
          <span className="note">{picked.size} selecionada{picked.size === 1 ? "" : "s"}</span>
          <div className="prv-mfoot">
            <button type="button" className="pei-btn" onClick={onClose}>Cancelar</button>
            <button type="button" className="pei-btn pei-btn-primary" onClick={inserir} disabled={!picked.size}>Inserir na prova</button>
          </div>
        </div>
      </div>
    </div>
  );
}
