"use client";

import { useEffect, useRef, useState } from "react";
import { construtorProvasApi } from "../../../_lib/api";
import {
  DIFFICULTY_OPTS, KIND_LABELS, KIND_ORDER,
  type ExamQuestion, type GenRequest, type GenResult, type QuestionKind,
} from "../../../_lib/construtorProvas";
import { BnccInput } from "./QuestionForm";
import { QuestionMeta, QuestionSummary, answerOf } from "./QuestionPreview";

type Form = Omit<GenRequest, "exam_id">;
const EMPTY: Form = {
  theme: "", quantity: 5, kinds: ["multiple_choice"], difficulty: "mista", content: "", objective: "", support_text: "",
  instructions: "", bncc: [], christian_worldview: false, neurodiversity: false,
};

/**
 * Gerar questões com IA (como no SuperPro): o professor descreve o tema, escolhe
 * tipos, quantidade e BNCC; confere o resultado e insere as que quiser na prova.
 * Componente e ano vêm da prova.
 */
export default function AiGenerateModal({
  examId, subjectName, gradeName, room, onInsert, onClose,
}: {
  examId: string;
  subjectName: string;
  gradeName: string;
  room: number;
  onInsert: (qs: ExamQuestion[]) => void;
  onClose: () => void;
}) {
  const [form, setForm] = useState<Form>({ ...EMPTY, quantity: Math.min(5, Math.max(1, room)) });
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<GenResult | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  const set = (p: Partial<Form>) => { setErr(null); setForm((f) => ({ ...f, ...p })); };
  const close = () => {
    if (loading) return;
    if (result && !window.confirm("Fechar sem inserir as questões geradas?")) return;
    onClose();
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") close(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  function toggleKind(k: QuestionKind) {
    set({ kinds: form.kinds.includes(k) ? form.kinds.filter((x) => x !== k) : [...form.kinds, k] });
  }

  async function gerar(e?: React.FormEvent) {
    e?.preventDefault();
    if (form.theme.trim().length < 3) { setErr("Descreva o tema (pelo menos 3 letras)."); return; }
    if (!form.kinds.length) { setErr("Selecione pelo menos um tipo de questão."); return; }
    setLoading(true); setErr(null);
    try {
      const r = await construtorProvasApi.generate({ ...form, exam_id: examId, theme: form.theme.trim() });
      if (!alive.current) return;
      setResult(r);
      setPicked(new Set(r.questions.map((q) => q.id)));
    } catch (e2) {
      const msg = e2 instanceof Error ? e2.message : "Não foi possível gerar as questões.";
      if (alive.current && msg !== "DEMO_READONLY") setErr(msg);
    } finally {
      if (alive.current) setLoading(false);
    }
  }

  function inserir() {
    if (!result) return;
    const qs = result.questions.filter((q) => picked.has(q.id));
    if (!qs.length) { setErr("Selecione ao menos uma questão para inserir."); return; }
    onInsert(qs);
  }

  const maxQty = Math.max(1, Math.min(10, room));

  return (
    <div className="pei-ovl" onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div className="pei-mdl prv-wide" role="dialog" aria-modal="true" aria-labelledby="prv-ai-t" aria-busy={loading}>
        <div className="pei-mh">
          <div>
            <p className="kk">✨ Gerar com IA</p>
            <h2 id="prv-ai-t">{result ? "Confira as questões geradas" : "Gerar questões com IA"}</h2>
            <p>{subjectName} · {gradeName}</p>
          </div>
          <button type="button" className="x" onClick={close} aria-label="Fechar" disabled={loading}>×</button>
        </div>

        {loading ? (
          <div className="pei-mb">
            <div className="prv-loading" role="status">
              <div className="spin" aria-hidden />
              <p>Gerando {form.quantity} quest{form.quantity === 1 ? "ão" : "ões"}… pode levar até 1 minuto.</p>
            </div>
          </div>
        ) : result ? (
          <>
            <div className="pei-mb">
              {result.warnings.length > 0 && (
                <div className="prv-warns">
                  <b>Revise antes de usar:</b>
                  <ul>{result.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul>
                </div>
              )}
              <div className="prv-list">
                {result.questions.map((q, i) => (
                  <label key={q.id} className="prv-pick">
                    <input type="checkbox" checked={picked.has(q.id)} aria-label={`Selecionar questão ${i + 1}`}
                      onChange={() => setPicked((s) => { const n = new Set(s); if (n.has(q.id)) n.delete(q.id); else n.add(q.id); return n; })} />
                    <div className="prv-qb">
                      <QuestionMeta q={q} warnings={false} />
                      {q.support_text && <p className="prv-qx" style={{ marginTop: 0 }}>{q.support_text}</p>}
                      <p className="prv-qp">{q.prompt}</p>
                      <QuestionSummary q={q} />
                      {answerOf(q) && <p className="prv-ans">Gabarito: {answerOf(q)}</p>}
                      {q.justification && <p className="prv-qx">💬 {q.justification}</p>}
                    </div>
                  </label>
                ))}
              </div>
              {err && <p className="pei-err" role="alert">{err}</p>}
            </div>
            <div className="pei-mf">
              <button type="button" className="pei-btn" onClick={() => { setResult(null); setErr(null); }}>← Voltar ao pedido</button>
              <div className="prv-mfoot">
                <button type="button" className="pei-btn" onClick={() => void gerar()}>Gerar de novo</button>
                <button type="button" className="pei-btn pei-btn-primary" onClick={inserir} disabled={!picked.size}>
                  Inserir selecionadas ({picked.size})
                </button>
              </div>
            </div>
          </>
        ) : (
          <form onSubmit={gerar} noValidate>
            <div className="pei-mb">
              <div>
                <label className="pei-fl" htmlFor="prv-ai-theme">Tema <span className="req">*</span></label>
                <input id="prv-ai-theme" type="text" value={form.theme} maxLength={500} autoFocus
                  onChange={(e) => set({ theme: e.target.value })} placeholder="Ex.: frações equivalentes; ciclo da água; verbos no passado" />
              </div>
              <div className="pei-c2">
                <div>
                  <label className="pei-fl" htmlFor="prv-ai-qty">Quantidade</label>
                  <input id="prv-ai-qty" type="number" min={1} max={maxQty} value={form.quantity}
                    onChange={(e) => set({ quantity: Math.min(maxQty, Math.max(1, Math.round(Number(e.target.value) || 1))) })} />
                </div>
                <div>
                  <label className="pei-fl" htmlFor="prv-ai-dif">Dificuldade</label>
                  <select id="prv-ai-dif" value={form.difficulty} onChange={(e) => set({ difficulty: e.target.value as Form["difficulty"] })}>
                    {DIFFICULTY_OPTS.map((d) => <option key={d.value} value={d.value}>{d.label}</option>)}
                  </select>
                </div>
              </div>
              <fieldset>
                <legend className="pei-fl">Tipos de questão</legend>
                <div className="prv-kchecks">
                  {KIND_ORDER.map((k) => (
                    <label key={k}><input type="checkbox" checked={form.kinds.includes(k)} onChange={() => toggleKind(k)} />{KIND_LABELS[k]}</label>
                  ))}
                </div>
              </fieldset>
              <div>
                <span className="pei-fl">Habilidades da BNCC <span style={{ fontWeight: 400 }}>(opcional — se escolher, a IA usa só estas)</span></span>
                <div className="pei-bncc">
                  {form.bncc.map((c) => (
                    <span className="pei-hab" key={c}>{c}
                      <button type="button" aria-label={`Remover ${c}`} onClick={() => set({ bncc: form.bncc.filter((x) => x !== c) })}>×</button>
                    </span>
                  ))}
                  {form.bncc.length < 10 && (
                    <BnccInput onAdd={(code) => {
                      const c = code.trim().toUpperCase();
                      if (!/^[A-Z0-9]{4,15}$/.test(c)) { setErr("Código BNCC inválido (ex.: EF04MA06)."); return; }
                      if (!form.bncc.includes(c)) set({ bncc: [...form.bncc, c] });
                    }} />
                  )}
                </div>
              </div>
              <div className="pei-c2">
                <div>
                  <label className="pei-fl" htmlFor="prv-ai-cont">Conteúdo <span style={{ fontWeight: 400 }}>(opcional)</span></label>
                  <textarea id="prv-ai-cont" value={form.content} maxLength={2000} style={{ minHeight: 64 }}
                    onChange={(e) => set({ content: e.target.value })} placeholder="O que foi trabalhado em aula" />
                </div>
                <div>
                  <label className="pei-fl" htmlFor="prv-ai-obj">Objetivo pedagógico <span style={{ fontWeight: 400 }}>(opcional)</span></label>
                  <textarea id="prv-ai-obj" value={form.objective} maxLength={1000} style={{ minHeight: 64 }}
                    onChange={(e) => set({ objective: e.target.value })} placeholder="O que o aluno deve demonstrar" />
                </div>
              </div>
              <div>
                <label className="pei-fl" htmlFor="prv-ai-sup">Texto de apoio <span style={{ fontWeight: 400 }}>(opcional — as questões se baseiam nele)</span></label>
                <textarea id="prv-ai-sup" value={form.support_text} maxLength={6000} style={{ minHeight: 64 }}
                  onChange={(e) => set({ support_text: e.target.value })} placeholder="Cole um texto, poema ou dados" />
              </div>
              <div>
                <label className="pei-fl" htmlFor="prv-ai-ins">Orientações adicionais <span style={{ fontWeight: 400 }}>(opcional)</span></label>
                <input id="prv-ai-ins" type="text" value={form.instructions} maxLength={1000}
                  onChange={(e) => set({ instructions: e.target.value })} placeholder="Ex.: use situações do dia a dia da criança" />
              </div>
              <fieldset>
                <legend className="pei-fl">Apoio</legend>
                <div className="prv-opts">
                  <label><input type="checkbox" checked={form.christian_worldview} onChange={(e) => set({ christian_worldview: e.target.checked })} />Cosmovisão cristã</label>
                  <label><input type="checkbox" checked={form.neurodiversity} onChange={(e) => set({ neurodiversity: e.target.checked })} />Linguagem para neuroatípicos</label>
                </div>
              </fieldset>
              {err && <p className="pei-err" role="alert">{err}</p>}
            </div>
            <div className="pei-mf">
              <span className="note">Confira tudo antes de aplicar: a IA pode errar.</span>
              <div className="prv-mfoot">
                <button type="button" className="pei-btn" onClick={close}>Cancelar</button>
                <button type="submit" className="pei-btn pei-btn-primary">✨ Gerar</button>
              </div>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
