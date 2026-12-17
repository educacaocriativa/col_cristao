"use client";

import "../pei/pei.css";
import "./provas.css";
import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { bancoQuestoesApi, construtorProvasApi } from "../../../_lib/api";
import { notify } from "../../../_lib/notify";
import {
  LIMITS, cloneQuestion, fmtValue, newQuestion, normalizeQuestion, openExamPackage, openExamPrint, questionProblem, totalValue,
  type ExamDetail, type ExamHeader, type ExamOptions, type ExamQuestion, type QuestionKind,
} from "../../../_lib/construtorProvas";
import HeaderFields, { headerError } from "./HeaderFields";
import QuestionForm, { KindPicker } from "./QuestionForm";
import { QuestionMeta, QuestionSummary } from "./QuestionPreview";
import AiGenerateModal from "./AiGenerateModal";
import BankPickerModal from "./BankPickerModal";
import { AdaptationsSection, AdaptedBanner, ReviewCard } from "./AdaptationPanels";
import ImportModal from "./ImportModal";
import ApprovalCard from "./ApprovalCard";

type Editing = { q: ExamQuestion; index: number; isNew: boolean };

const CONFLICT_MSG = "Esta prova mudou em outra tela (ou foi gerada de novo). Recarregue a página para ver a versão atual.";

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
  const [version, setVersion] = useState(0); // a mesma, para a tela
  const [reviewedVersion, setReviewedVersion] = useState<number | null>(null);
  const [roteiro, setRoteiro] = useState(""); // versão adaptada: um passo por linha
  const changeRef = useRef(0); // contador de alterações locais
  const savedChangeRef = useRef(0); // contador no último salvamento bem-sucedido
  const inFlightRef = useRef<Promise<number | null> | null>(null); // salvamento em andamento

  const [picking, setPicking] = useState(false);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [dragFrom, setDragFrom] = useState<number | null>(null);
  const [dragOver, setDragOver] = useState<number | null>(null);
  const [aiOpen, setAiOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [imported, setImported] = useState(0); // conta importações (chama a atenção para adaptar)
  const [bankOpen, setBankOpen] = useState(false);
  const [bankBusy, setBankBusy] = useState<string | null>(null);
  const [inBank, setInBank] = useState<Set<string>>(() => new Set());

  useEffect(() => {
    let alive = true;
    construtorProvasApi.get(examId)
      .then((e) => {
        if (!alive) return;
        setExam(e);
        setHeader(pickHeader(e));
        setQuestions((e.questions ?? []).map(normalizeQuestion));
        versionRef.current = e.version;
        setVersion(e.version);
        setReviewedVersion(e.reviewed_version);
        setRoteiro((e.adaptation?.report.roteiro ?? []).join("\n"));
        setDirty(false); setConflict(false); setSaveError(null); setLoadError(null);
        // Veio do atalho "📷 Importar prova" da lista: abre a importação uma vez.
        const url = new URL(window.location.href);
        if (url.searchParams.get("importar") === "1") {
          url.searchParams.delete("importar");
          window.history.replaceState(null, "", url.pathname + url.search);
          if (!e.is_adapted) setImportOpen(true);
        }
        return construtorProvasApi.options(e.school_id).then((o) => { if (alive) setOptions(o); });
      })
      .catch((err) => { if (alive) setLoadError(err instanceof Error ? err.message : "Não foi possível carregar a prova."); });
    return () => { alive = false; };
  }, [examId, reload]);

  const touch = useCallback(() => { changeRef.current += 1; setDirty(true); setSaveError(null); }, []);
  const patchHeader = (p: Partial<ExamHeader>) => { touch(); setHeader((h) => (h ? { ...h, ...p } : h)); };
  const setQs = (fn: (qs: ExamQuestion[]) => ExamQuestion[]) => { touch(); setQuestions(fn); };

  const headerProblem = header ? headerError(header) : null;

  const isAdapted = !!exam?.is_adapted;
  /** Salva e devolve a versão salva (null se não salvou). */
  const salvar = useCallback(async (opts?: { auto?: boolean }): Promise<number | null> => {
    const auto = opts?.auto === true;
    if (!header) return null;
    // Um salvamento por vez: dois PUTs com a mesma versão dariam um falso conflito.
    while (inFlightRef.current) {
      const prev = await inFlightRef.current;
      if (auto) return prev;
      if (prev != null && changeRef.current === savedChangeRef.current) return prev; // já salvou tudo
    }
    if (conflict) { if (!auto) notify(CONFLICT_MSG, "error"); return null; }
    const roteiroLines = roteiro.split("\n").map((x) => x.trim()).filter(Boolean);
    const problem = headerError(header) ?? questions.map((q, i) => questionProblem(q, i + 1)).find(Boolean)
      ?? (roteiroLines.length > 8 ? "O roteiro aceita no máximo 8 passos." : roteiroLines.some((x) => x.length > 200) ? "Cada passo do roteiro aceita no máximo 200 caracteres." : null);
    if (problem) { if (!auto) notify(problem, "error"); return null; }
    const changeAtStart = changeRef.current;
    setSaving(true);
    let release!: (v: number | null) => void;
    inFlightRef.current = new Promise<number | null>((res) => { release = res; });
    let result: number | null = null;
    try {
      const r = await construtorProvasApi.save(examId, {
        ...header, title: header.title.trim(), version: versionRef.current, questions,
        ...(isAdapted ? { roteiro: roteiroLines } : {}),
      });
      versionRef.current = r.version;
      savedChangeRef.current = changeAtStart;
      result = r.version;
      setVersion(r.version);
      setSavedAt(new Date());
      setSaveError(null);
      if (changeRef.current === changeAtStart) setDirty(false);
      if (!auto) notify("Prova salva.", "success");
      return r.version;
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Não foi possível salvar a prova.";
      if (msg === "DEMO_READONLY") { setDirty(false); return null; }
      if (/alterada em outra tela/i.test(msg)) setConflict(true);
      setSaveError(msg);
      if (!auto) notify(msg, "error");
      return null;
    } finally {
      inFlightRef.current = null;
      release(result);
      setSaving(false);
    }
  }, [header, questions, examId, conflict, roteiro, isAdapted]);

  // Salvamento automático.
  useEffect(() => {
    if (!dirty || saving || saveError || headerProblem) return;
    const t = window.setTimeout(() => void salvar({ auto: true }), 4000);
    return () => window.clearTimeout(t);
  }, [dirty, saving, saveError, headerProblem, header, questions, roteiro, salvar]);

  // Aviso ao fechar com alteração não salva.
  useEffect(() => {
    if (!dirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ""; };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [dirty]);

  const reviewOk = reviewedVersion != null && reviewedVersion === version && !dirty;
  /** Por que não dá para imprimir agora (revisão da adaptada ou aprovação da coordenação). */
  const printReason = exam?.is_adapted && !reviewOk
    ? "Revise a versão adaptada (cartão “Revisão obrigatória”) para liberar a impressão."
    : exam?.approval_block ?? null;
  const printBlocked = !!printReason;
  /** Enviada ou aprovada: ninguém edita (o fluxo destrava). */
  const locked = isAdapted
    ? exam?.base_status === "pending" || exam?.base_status === "approved"
    : exam?.status === "pending" || exam?.status === "approved";

  async function imprimir(gabarito: boolean) {
    if (printReason) { notify(printReason, "error"); return; }
    // Abre a aba já (o navegador bloqueia janela aberta depois de esperar o servidor).
    const w = window.open("", "_blank");
    if (dirty) {
      const ok = await salvar();
      if (ok == null) { w?.close(); return; }
    }
    openExamPrint(examId, gabarito, w);
  }

  async function pacote() {
    if (printReason) { notify(printReason, "error"); return; }
    if (!header?.class_id) { notify("Escolha a turma no cabeçalho para gerar o pacote da turma.", "error"); return; }
    const w = window.open("", "_blank");
    if (dirty) {
      const ok = await salvar();
      if (ok == null) { w?.close(); return; }
    }
    openExamPackage(examId, w);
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
    if (locked) return;
    if (from === to || to < 0 || to >= questions.length) return;
    setQs((qs) => { const next = [...qs]; const [it] = next.splice(from, 1); next.splice(to, 0, it); return next; });
  };

  function duplicateQuestion(i: number) {
    if (questions.length >= LIMITS.questions) { notify(`A prova aceita no máximo ${LIMITS.questions} questões.`, "error"); return; }
    setQs((qs) => [...qs.slice(0, i + 1), cloneQuestion(qs[i]), ...qs.slice(i + 1)]);
  }

  /** Insere no fim da prova (IA ou banco). Cada questão ganha um id novo. */
  function insertQuestions(qs: ExamQuestion[]) {
    const room = LIMITS.questions - questions.length;
    const add = qs.slice(0, room).map((q) => cloneQuestion(normalizeQuestion(q)));
    if (!add.length) return;
    setQs((cur) => [...cur, ...add]);
    notify(`${add.length} quest${add.length === 1 ? "ão inserida" : "ões inseridas"} no fim da prova.`, "success");
    if (qs.length > room) notify(`A prova aceita no máximo ${LIMITS.questions} questões; ${qs.length - room} ficaram de fora.`, "error");
  }

  async function saveToBank(q: ExamQuestion) {
    if (!header) return;
    setBankBusy(q.id);
    try {
      const r = await bancoQuestoesApi.save({ subject_id: header.subject_id, grade_level_id: header.grade_level_id, question: q, source_exam_id: examId });
      setInBank((s) => new Set(s).add(q.id));
      notify(r.updated ? "Questão atualizada no banco da escola." : "Questão salva no banco da escola.", "success");
    } catch (e) {
      if (!(e instanceof Error && e.message === "DEMO_READONLY")) notify(e instanceof Error ? e.message : "Não foi possível salvar no banco.", "error");
    } finally { setBankBusy(null); }
  }

  /** Revisão: volta a questão original (ou a recoloca, se a adaptação a tirou). */
  function restoreOriginal(orig: ExamQuestion) {
    const order = (exam?.adaptation?.report.changes ?? []).map((c) => c.id);
    setQs((qs) => {
      const at = qs.findIndex((q) => q.id === orig.id);
      if (at >= 0) return qs.map((q, i) => (i === at ? normalizeQuestion(structuredClone(orig)) : q));
      const pos = order.indexOf(orig.id);
      let insertAt = 0;
      qs.forEach((q, i) => { const k = order.indexOf(q.id); if (k >= 0 && k < pos) insertAt = i + 1; });
      return [...qs.slice(0, insertAt), normalizeQuestion(structuredClone(orig)), ...qs.slice(insertAt)];
    });
    notify("Questão original restaurada. Salve e revise de novo.", "success");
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
          <button type="button" className="pei-btn" onClick={() => imprimir(false)} disabled={conflict || printBlocked}
            title={printReason ?? undefined}>🖨️ Folha do aluno</button>
          <button type="button" className="pei-btn" onClick={() => imprimir(true)} disabled={conflict || printBlocked}
            title={printReason ?? undefined}>🔑 Gabarito</button>
          {!isAdapted && (
            <button type="button" className="pei-btn" onClick={() => void pacote()} disabled={conflict || printBlocked || !header.class_id}
              title={printReason ?? (!header.class_id ? "Escolha a turma no cabeçalho para gerar o pacote." : "Uma prova por aluno da turma (adaptada para quem tem PEI) e os gabaritos")}>📦 Pacote da turma</button>
          )}
          {exam.can_delete && <button type="button" className="pei-btn pei-btn-danger" onClick={excluir}>Excluir</button>}
        </div>
      </div>

      {conflict && (
        <div className="prv-msg err" role="alert">
          Esta prova foi alterada em outra tela (ou por outra pessoa). Recarregue para ver a versão atual — as alterações feitas aqui depois disso não foram salvas.
          <button type="button" className="pei-btn" onClick={() => { setDirty(false); setReload((n) => n + 1); }}>Recarregar</button>
        </div>
      )}

      {exam.is_adapted && <AdaptedBanner exam={exam} basePath={basePath} />}
      {exam.is_adapted && locked && <div className="prv-msg" role="status">🔒 A prova original está enviada ou aprovada pela coordenação, então esta versão adaptada fica travada para edição. Para mudar, reabra (ou cancele o envio) da prova original.</div>}
      {exam.is_adapted && reviewOk && exam.approval_block && <div className="prv-msg" role="status">🔒 {exam.approval_block}</div>}
      {!isAdapted && (exam.approval_required || exam.status !== "draft") && (
        <ApprovalCard key={`${reload}-${exam.status}`} exam={exam} version={version} dirty={dirty} save={() => salvar()}
          onChanged={() => { setDirty(false); setReload((n) => n + 1); }} />
      )}

      <section className="pei-card">
        <div className="pei-ch"><span className="b">📋</span><h2>Cabeçalho</h2><span className="hint">{"// sai no topo da prova"}</span></div>
        <div className="pei-cb">
          <fieldset className="prv-fs" disabled={locked}>
            {options
              ? <HeaderFields idPrefix="prv-ed" value={header} options={options} onChange={patchHeader} withInstructions currentGradeName={exam.grade_name} />
              : <div className="pei-skel" />}
          </fieldset>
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
          <fieldset className="prv-fs" disabled={locked}>
          {questions.length === 0 ? (
            <div className="prv-empty">Nenhuma questão ainda. Clique em &quot;+ Adicionar questão&quot; para começar.</div>
          ) : (
            <ol className="prv-qs" aria-label="Questões da prova">
              {questions.map((q, i) => {
                return (
                  <li key={q.id}
                    className={`prv-q${dragFrom === i ? " drag" : ""}${dragOver === i && dragFrom !== null && dragFrom !== i ? " over" : ""}`}
                    draggable={!locked}
                    onDragStart={(e) => { setDragFrom(i); e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", String(i)); }}
                    onDragOver={(e) => { if (dragFrom === null) return; e.preventDefault(); e.dataTransfer.dropEffect = "move"; if (dragOver !== i) setDragOver(i); }}
                    onDrop={(e) => { e.preventDefault(); if (dragFrom !== null) move(dragFrom, i); setDragFrom(null); setDragOver(null); }}
                    onDragEnd={() => { setDragFrom(null); setDragOver(null); }}
                  >
                    <span className="prv-grip" aria-hidden title="Arraste para mudar a ordem">⠿</span>
                    <span className="prv-qn">{i + 1}</span>
                    <div className="prv-qb">
                      <QuestionMeta q={q}>{inBank.has(q.id) && <span className="prv-inbank">★ no banco</span>}</QuestionMeta>
                      <p className={`prv-qp${q.prompt.trim() ? "" : " empty"}`}>{q.prompt.trim() || "(sem enunciado)"}</p>
                      <QuestionSummary q={q} />
                    </div>
                    <div className="prv-qa">
                      <button type="button" title="Subir" aria-label={`Subir questão ${i + 1}`} disabled={i === 0} onClick={() => move(i, i - 1)}>↑</button>
                      <button type="button" title="Descer" aria-label={`Descer questão ${i + 1}`} disabled={i === questions.length - 1} onClick={() => move(i, i + 1)}>↓</button>
                      <button type="button" title="Editar" aria-label={`Editar questão ${i + 1}`} onClick={() => setEditing({ q, index: i, isNew: false })}>✏️</button>
                      <button type="button" title="Duplicar" aria-label={`Duplicar questão ${i + 1}`} onClick={() => duplicateQuestion(i)}>⧉</button>
                      {!exam.is_adapted && <button type="button" title="Salvar no banco da escola" aria-label={`Salvar questão ${i + 1} no banco`} disabled={bankBusy === q.id} onClick={() => saveToBank(q)}>⭐</button>}
                      <button type="button" className="del" title="Excluir" aria-label={`Excluir questão ${i + 1}`} onClick={() => removeQuestion(i)}>🗑️</button>
                    </div>
                  </li>
                );
              })}
            </ol>
          )}
          <div style={{ marginTop: 14 }}>
            <div className="prv-addrow">
              <button type="button" className="pei-addbtn" onClick={() => setPicking(true)} disabled={questions.length >= LIMITS.questions}>+ Adicionar questão</button>
              <button type="button" className="pei-addbtn prv-ai" onClick={() => setAiOpen(true)} disabled={questions.length >= LIMITS.questions}>✨ Gerar com IA</button>
              <button type="button" className="pei-addbtn" onClick={() => setBankOpen(true)} disabled={questions.length >= LIMITS.questions}>📚 Banco da escola</button>
              {!isAdapted && <button type="button" className="pei-addbtn" onClick={() => setImportOpen(true)} disabled={questions.length >= LIMITS.questions}>📷 Importar PDF/foto</button>}
            </div>
          </div>
          </fieldset>
        </div>
      </section>

      {exam.is_adapted ? (
        <ReviewCard key={reload} exam={exam} conflict={conflict} onReload={() => { setDirty(false); setReload((n) => n + 1); }} questions={questions} version={version} reviewedVersion={reviewedVersion}
          dirty={dirty} saving={saving} save={() => salvar()} onRestore={restoreOriginal}
          roteiro={roteiro} onRoteiro={(t) => { touch(); setRoteiro(t); }} locked={locked}
          onReviewed={(v, at) => { setReviewedVersion(v); setExam((e) => (e ? { ...e, reviewed_version: v, reviewed_at: at, reviewed_by_name: null } : e)); }} />
      ) : (
        <AdaptationsSection examId={examId} basePath={basePath} hasQuestions={questions.length > 0} locked={locked} nudge={imported}
          beforeAdapt={async () => !dirty || (await salvar()) != null} />
      )}

      <div className="pei-foot">
        <span className={`pei-saved${status.err ? " err" : ""}`} role="status">{status.t}</span>
        <div className="acts">
          <button type="button" className="pei-btn pei-btn-primary" onClick={() => void salvar()} disabled={saving || conflict || locked || (!dirty && !saveError)}>
            {saving ? "Salvando…" : "Salvar"}
          </button>
        </div>
      </div>

      {aiOpen && (
        <AiGenerateModal examId={examId} subjectName={exam.subject_name} gradeName={exam.grade_name}
          room={LIMITS.questions - questions.length} onInsert={(qs) => { insertQuestions(qs); setAiOpen(false); }} onClose={() => setAiOpen(false)} />
      )}
      {importOpen && (
        <ImportModal examId={examId} subjectId={header.subject_id} gradeId={header.grade_level_id} subjectName={exam.subject_name} gradeName={exam.grade_name}
          room={LIMITS.questions - questions.length} canInsert={!locked}
          onInsert={(qs) => { insertQuestions(qs); setImported((n) => n + 1); }} onClose={() => setImportOpen(false)} />
      )}
      {bankOpen && options && (
        <BankPickerModal options={options} subjectId={header.subject_id} gradeId={header.grade_level_id}
          room={LIMITS.questions - questions.length} onInsert={(qs) => { insertQuestions(qs); setBankOpen(false); }} onClose={() => setBankOpen(false)} />
      )}
      {picking && <KindPicker onPick={addQuestion} onClose={() => setPicking(false)} />}
      {editing && (
        <QuestionForm key={editing.q.id} initial={editing.q} number={editing.index + 1} maxAlternatives={maxAlt}
          onSave={saveQuestion} onClose={() => setEditing(null)} withSteps={exam.is_adapted} />
      )}
    </div>
  );
}
