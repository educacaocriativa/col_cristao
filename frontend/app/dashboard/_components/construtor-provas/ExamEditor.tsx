"use client";

import "../pei/pei.css";
import "./provas.css";
import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { construtorProvasApi } from "../../../_lib/api";
import { notify } from "../../../_lib/notify";
import {
  KIND_LABELS, LIMITS, cloneQuestion, completeParts, fmtValue, letter, newQuestion, normalizeQuestion, openExamPrint,
  questionProblem, questionWarnings, totalValue,
  type ExamDetail, type ExamHeader, type ExamOptions, type ExamQuestion, type QuestionKind,
} from "../../../_lib/construtorProvas";
import HeaderFields, { headerError } from "./HeaderFields";
import QuestionForm, { KindPicker } from "./QuestionForm";

type Editing = { q: ExamQuestion; index: number; isNew: boolean };

const pickHeader = (e: ExamDetail): ExamHeader => ({
  title: e.title, subject_id: e.subject_id, grade_level_id: e.grade_level_id, class_id: e.class_id,
  exam_date: e.exam_date, instructions: e.instructions,
});

/** Editor de uma prova: cabeçalho + questões. Salva sozinho 4 s depois da última alteração. */
export default function ExamEditor({ examId, basePath }: { examId: string; basePath: string }) {
  const router = useRouter();
  const [exam, setExam] = useState<ExamDetail | null>(null);
  const [options, setOptions] = useState<ExamOptions | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);

  const [header, setHeader] = useState<ExamHeader | null>(null);
  const [questions, setQuestions] = useState<ExamQuestion[]>([]);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savedAt, setSavedAt] = useState<Date | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const versionRef = useRef(0); // versão da prova no servidor
  const changeRef = useRef(0); // contador de alterações locais

  const [picking, setPicking] = useState(false);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [dragFrom, setDragFrom] = useState<number | null>(null);
  const [dragOver, setDragOver] = useState<number | null>(null);

  useEffect(() => {
    let alive = true;
    construtorProvasApi.get(examId)
      .then((e) => {
        if (!alive) return;
        setExam(e);
        setHeader(pickHeader(e));
        setQuestions((e.questions ?? []).map(normalizeQuestion));
        versionRef.current = e.version;
        setDirty(false); setConflict(false); setSaveError(null); setLoadError(null);
        return construtorProvasApi.options(e.school_id).then((o) => { if (alive) setOptions(o); });
      })
      .catch((err) => { if (alive) setLoadError(err instanceof Error ? err.message : "Não foi possível carregar a prova."); });
    return () => { alive = false; };
  }, [examId, reload]);

  const touch = useCallback(() => { changeRef.current += 1; setDirty(true); setSaveError(null); }, []);
  const patchHeader = (p: Partial<ExamHeader>) => { touch(); setHeader((h) => (h ? { ...h, ...p } : h)); };
  const setQs = (fn: (qs: ExamQuestion[]) => ExamQuestion[]) => { touch(); setQuestions(fn); };

  const headerProblem = header ? headerError(header) : null;

  const salvar = useCallback(async (opts?: { auto?: boolean }): Promise<boolean> => {
    if (!header || conflict) return false;
    const auto = opts?.auto === true;
    const problem = headerError(header) ?? questions.map((q, i) => questionProblem(q, i + 1)).find(Boolean) ?? null;
    if (problem) { if (!auto) notify(problem, "error"); return false; }
    const changeAtStart = changeRef.current;
    setSaving(true);
    try {
      const r = await construtorProvasApi.save(examId, { ...header, title: header.title.trim(), version: versionRef.current, questions });
      versionRef.current = r.version;
      setSavedAt(new Date());
      setSaveError(null);
      if (changeRef.current === changeAtStart) setDirty(false);
      if (!auto) notify("Prova salva.", "success");
      return true;
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Não foi possível salvar a prova.";
      if (msg === "DEMO_READONLY") { setDirty(false); return false; }
      if (/alterada em outra tela/i.test(msg)) setConflict(true);
      setSaveError(msg);
      if (!auto) notify(msg, "error");
      return false;
    } finally {
      setSaving(false);
    }
  }, [header, questions, examId, conflict]);

  // Salvamento automático.
  useEffect(() => {
    if (!dirty || saving || saveError || headerProblem) return;
    const t = window.setTimeout(() => void salvar({ auto: true }), 4000);
    return () => window.clearTimeout(t);
  }, [dirty, saving, saveError, headerProblem, header, questions, salvar]);

  // Aviso ao fechar com alteração não salva.
  useEffect(() => {
    if (!dirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ""; };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [dirty]);

  async function imprimir(gabarito: boolean) {
    // Abre a aba já (o navegador bloqueia janela aberta depois de esperar o servidor).
    const w = window.open("", "_blank");
    if (dirty) {
      const ok = await salvar();
      if (!ok) { w?.close(); return; }
    }
    openExamPrint(examId, gabarito, w);
  }

  async function excluir() {
    if (!exam) return;
    if (!window.confirm(`Excluir a prova "${exam.title}"? Esta ação não pode ser desfeita.`)) return;
    try {
      await construtorProvasApi.remove(examId);
      setDirty(false);
      notify("Prova excluída.", "success");
      router.push(basePath);
    } catch (e) {
      if (!(e instanceof Error && e.message === "DEMO_READONLY")) notify(e instanceof Error ? e.message : "Não foi possível excluir.", "error");
    }
  }

  const maxAlt = options?.grades.find((g) => g.id === header?.grade_level_id)?.max_alternatives ?? 5;

  function addQuestion(kind: QuestionKind) {
    setPicking(false);
    if (questions.length >= LIMITS.questions) { notify(`A prova aceita no máximo ${LIMITS.questions} questões.`, "error"); return; }
    setEditing({ q: newQuestion(kind, maxAlt), index: questions.length, isNew: true });
  }

  function saveQuestion(q: ExamQuestion) {
    if (!editing) return;
    const { index, isNew } = editing;
    setQs((qs) => (isNew ? [...qs.slice(0, index), q, ...qs.slice(index)] : qs.map((x, i) => (i === index ? q : x))));
    setEditing(null);
  }

  const move = (from: number, to: number) => {
    if (from === to || to < 0 || to >= questions.length) return;
    setQs((qs) => { const next = [...qs]; const [it] = next.splice(from, 1); next.splice(to, 0, it); return next; });
  };

  function duplicateQuestion(i: number) {
    if (questions.length >= LIMITS.questions) { notify(`A prova aceita no máximo ${LIMITS.questions} questões.`, "error"); return; }
    setQs((qs) => [...qs.slice(0, i + 1), cloneQuestion(qs[i]), ...qs.slice(i + 1)]);
  }

  function removeQuestion(i: number) {
    if (!window.confirm(`Excluir a questão ${i + 1}?`)) return;
    setQs((qs) => qs.filter((_, j) => j !== i));
  }

  if (loadError) {
    const notFound = /não encontrad/i.test(loadError);
    return (
      <div className="pei-root">
        <div className="pei-state">
          <div className="ic">⚠️</div>
          <h2>{notFound ? "Prova não encontrada" : "Não foi possível carregar"}</h2>
          <p>{notFound ? "Esta prova não existe, foi excluída ou não está entre as suas." : loadError}</p>
          <div style={{ display: "flex", gap: 8, justifyContent: "center" }}>
            <Link href={basePath} className="pei-btn">← Voltar às provas</Link>
            {!notFound && <button type="button" className="pei-btn pei-btn-primary" onClick={() => { setLoadError(null); setReload((n) => n + 1); }}>Tentar de novo</button>}
          </div>
        </div>
      </div>
    );
  }
  if (!exam || !header) {
    return <div className="pei-root"><div className="pei-skel" /><div className="pei-skel" style={{ height: 240 }} /></div>;
  }

  const total = totalValue(questions);
  const status = conflict ? { t: "Não salvo — a prova mudou em outra tela", err: true }
    : saving ? { t: "Salvando…", err: false }
    : saveError ? { t: saveError, err: true }
    : dirty ? { t: headerProblem ? headerProblem : "Alterações não salvas", err: !!headerProblem }
    : savedAt ? { t: `Salvo às ${savedAt.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}`, err: false }
    : { t: "Tudo salvo", err: false };

  return (
    <div className="pei-root">
      <p className="pei-crumb"><Link href={basePath}>← Construtor de provas</Link></p>

      <div className="prv-head">
        <div>
          <h1>{header.title.trim() || "Prova sem título"}</h1>
          <p>
            {exam.school_name}{exam.creator_name ? ` · criada por ${exam.creator_name}` : ""}
            {exam.updated_by_name && exam.updated_by_name !== exam.creator_name ? ` · última edição de ${exam.updated_by_name}` : ""}
          </p>
        </div>
        <div className="prv-acts">
          <button type="button" className="pei-btn" onClick={() => imprimir(false)} disabled={conflict}>🖨️ Folha do aluno</button>
          <button type="button" className="pei-btn" onClick={() => imprimir(true)} disabled={conflict}>🔑 Gabarito</button>
          {exam.can_delete && <button type="button" className="pei-btn pei-btn-danger" onClick={excluir}>Excluir</button>}
        </div>
      </div>

      {conflict && (
        <div className="prv-msg err" role="alert">
          Esta prova foi alterada em outra tela (ou por outra pessoa). Recarregue para ver a versão atual — as alterações feitas aqui depois disso não foram salvas.
          <button type="button" className="pei-btn" onClick={() => { setDirty(false); setReload((n) => n + 1); }}>Recarregar</button>
        </div>
      )}

      <section className="pei-card">
        <div className="pei-ch"><span className="b">📋</span><h2>Cabeçalho</h2><span className="hint">{"// sai no topo da prova"}</span></div>
        <div className="pei-cb">
          {options
            ? <HeaderFields idPrefix="prv-ed" value={header} options={options} onChange={patchHeader} withInstructions />
            : <div className="pei-skel" />}
        </div>
      </section>

      <section className="pei-card">
        <div className="pei-ch">
          <span className="b">📝</span><h2>Questões</h2>
          <div className="prv-stats" style={{ marginLeft: "auto" }}>
            <span className="prv-stat"><b>{questions.length}</b> quest{questions.length === 1 ? "ão" : "ões"}</span>
            <span className="prv-stat">valor total <b>{fmtValue(total)}</b></span>
          </div>
        </div>
        <div className="pei-cb">
          {questions.length === 0 ? (
            <div className="prv-empty">Nenhuma questão ainda. Clique em &quot;+ Adicionar questão&quot; para começar.</div>
          ) : (
            <ol className="prv-qs" aria-label="Questões da prova">
              {questions.map((q, i) => {
                const warns = questionWarnings(q);
                return (
                  <li key={q.id}
                    className={`prv-q${dragFrom === i ? " drag" : ""}${dragOver === i && dragFrom !== null && dragFrom !== i ? " over" : ""}`}
                    draggable
                    onDragStart={(e) => { setDragFrom(i); e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", String(i)); }}
                    onDragOver={(e) => { if (dragFrom === null) return; e.preventDefault(); e.dataTransfer.dropEffect = "move"; if (dragOver !== i) setDragOver(i); }}
                    onDrop={(e) => { e.preventDefault(); if (dragFrom !== null) move(dragFrom, i); setDragFrom(null); setDragOver(null); }}
                    onDragEnd={() => { setDragFrom(null); setDragOver(null); }}
                  >
                    <span className="prv-grip" aria-hidden title="Arraste para mudar a ordem">⠿</span>
                    <span className="prv-qn">{i + 1}</span>
                    <div className="prv-qb">
                      <div className="prv-qmeta">
                        <span className="prv-kind">{KIND_LABELS[q.kind]}</span>
                        {q.value != null && <span className="prv-val">valor {fmtValue(q.value)}</span>}
                        {q.skill_references.map((c) => <span key={c} className="pei-hab">{c}</span>)}
                        {warns.map((w) => <span key={w} className="prv-warn">⚠ {w}</span>)}
                      </div>
                      <p className={`prv-qp${q.prompt.trim() ? "" : " empty"}`}>{q.prompt.trim() || "(sem enunciado)"}</p>
                      <QuestionSummary q={q} />
                    </div>
                    <div className="prv-qa">
                      <button type="button" title="Subir" aria-label={`Subir questão ${i + 1}`} disabled={i === 0} onClick={() => move(i, i - 1)}>↑</button>
                      <button type="button" title="Descer" aria-label={`Descer questão ${i + 1}`} disabled={i === questions.length - 1} onClick={() => move(i, i + 1)}>↓</button>
                      <button type="button" title="Editar" aria-label={`Editar questão ${i + 1}`} onClick={() => setEditing({ q, index: i, isNew: false })}>✏️</button>
                      <button type="button" title="Duplicar" aria-label={`Duplicar questão ${i + 1}`} onClick={() => duplicateQuestion(i)}>⧉</button>
                      <button type="button" className="del" title="Excluir" aria-label={`Excluir questão ${i + 1}`} onClick={() => removeQuestion(i)}>🗑️</button>
                    </div>
                  </li>
                );
              })}
            </ol>
          )}
          <div style={{ marginTop: 14 }}>
            <button type="button" className="pei-addbtn" onClick={() => setPicking(true)} disabled={questions.length >= LIMITS.questions}>+ Adicionar questão</button>
          </div>
        </div>
      </section>

      <div className="pei-foot">
        <span className={`pei-saved${status.err ? " err" : ""}`} role="status">{status.t}</span>
        <div className="acts">
          <button type="button" className="pei-btn pei-btn-primary" onClick={() => void salvar()} disabled={saving || conflict || (!dirty && !saveError)}>
            {saving ? "Salvando…" : "Salvar"}
          </button>
        </div>
      </div>

      {picking && <KindPicker onPick={addQuestion} onClose={() => setPicking(false)} />}
      {editing && (
        <QuestionForm key={editing.q.id} initial={editing.q} number={editing.index + 1} maxAlternatives={maxAlt}
          onSave={saveQuestion} onClose={() => setEditing(null)} />
      )}
    </div>
  );
}

/** Resumo do conteúdo da questão no cartão. */
function QuestionSummary({ q }: { q: ExamQuestion }) {
  if (q.kind === "multiple_choice" && q.alternatives.length) {
    return (
      <p className="prv-qx">
        {q.alternatives.map((a, i) => (
          <span key={i} className={a.correct ? "ok" : undefined}>{letter(i)}) {a.text || "…"}{a.correct ? " ✓" : ""}{i < q.alternatives.length - 1 ? "   " : ""}</span>
        ))}
      </p>
    );
  }
  if (q.kind === "true_false" && q.true_false_items.length) {
    return <p className="prv-qx">{q.true_false_items.map((t, i) => <span key={i}>({t.value}) {t.text || "…"}{i < q.true_false_items.length - 1 ? " · " : ""}</span>)}</p>;
  }
  if (q.kind === "multiple_questions" && q.sub_questions.length) {
    return <p className="prv-qx">{q.sub_questions.map((s, i) => <span key={i}>{letter(i)}) {s.text || "…"}{i < q.sub_questions.length - 1 ? " · " : ""}</span>)}</p>;
  }
  if (q.kind === "complete" && q.complete_text.trim()) {
    return (
      <p className="prv-qx">
        {completeParts(q.complete_text, q.hidden_words).map((p, i) =>
          p.t === "text" ? <span key={i}>{p.v}</span> : <span key={i} className="ok">[{p.answer || "___"}]</span>)}
      </p>
    );
  }
  if (q.kind === "short_answer" || q.kind === "discursive") {
    return <p className="prv-qx">{q.response_lines} linha{q.response_lines === 1 ? "" : "s"}{q.response_lines_blank ? " (espaço em branco)" : ""}{q.expected_answer ? ` · gabarito: ${q.expected_answer}` : ""}</p>;
  }
  return null;
}
