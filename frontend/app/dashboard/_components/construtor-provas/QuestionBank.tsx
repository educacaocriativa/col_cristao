"use client";

import "../pei/pei.css";
import "./provas.css";
import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { bancoQuestoesApi, construtorProvasApi } from "../../../_lib/api";
import { notify } from "../../../_lib/notify";
import { useStoredUser } from "../../../_lib/useStoredUser";
import {
  cloneQuestion, fmtDate, newQuestion, normalizeQuestion,
  type BankItem, type ExamListRow, type ExamOptions, type ExamQuestion, type QuestionKind,
} from "../../../_lib/construtorProvas";
import { BankFilterBar, BankGroupsHint, useBank, usesLabel, type Filters } from "./bankShared";
import QuestionForm, { KindPicker } from "./QuestionForm";
import { QuestionMeta, QuestionSummary, answerOf } from "./QuestionPreview";

type Editing = { item: BankItem | null; q: ExamQuestion; subject_id: string; grade_level_id: string };
const NO_OPTIONS: ExamOptions = { subjects: [], grades: [], classes: [] };

/** Banco de questões da unidade. basePath = rota do construtor, ex.: /dashboard/piloto/construtor-provas */
export default function QuestionBank({ basePath }: { basePath: string }) {
  const router = useRouter();
  const { user } = useStoredUser();
  const isSuper = user?.role === "super_admin";
  const [options, setOptions] = useState<ExamOptions | null>(null);
  const [f, setF] = useState<Filters>({ q: "", subject_id: "", grade_level_id: "", kind: "", bncc: "", mine: false });
  const [reload, setReload] = useState(0);
  const { items, total, all, groups, error, loading, more } = useBank(f, reload);
  const [picking, setPicking] = useState(false);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [using, setUsing] = useState<BankItem | null>(null);

  useEffect(() => {
    let alive = true;
    construtorProvasApi.options()
      .then((o) => { if (alive) setOptions(o); })
      .catch(() => { if (alive) setOptions(NO_OPTIONS); });
    return () => { alive = false; };
  }, []);

  const filtered = !!(f.q || f.subject_id || f.grade_level_id || f.kind || f.bncc || f.mine);

  async function remover(it: BankItem) {
    if (!window.confirm("Remover esta questão do banco da escola? As provas que já usaram a questão não mudam.")) return;
    try {
      await bancoQuestoesApi.remove(it.id);
      notify("Questão removida do banco.", "success");
      setReload((n) => n + 1);
    } catch (e) {
      if (!(e instanceof Error && e.message === "DEMO_READONLY")) notify(e instanceof Error ? e.message : "Não foi possível remover.", "error");
    }
  }

  async function salvar(q: ExamQuestion): Promise<string | null> {
    if (!editing) return null;
    if (!editing.subject_id) return "Escolha o componente curricular.";
    if (!editing.grade_level_id) return "Escolha o ano ou série.";
    const body = { subject_id: editing.subject_id, grade_level_id: editing.grade_level_id, question: q };
    try {
      if (editing.item) await bancoQuestoesApi.update(editing.item.id, body);
      else await bancoQuestoesApi.save(body);
      notify(editing.item ? "Questão atualizada." : "Questão salva no banco da escola.", "success");
      setEditing(null);
      setReload((n) => n + 1);
      return null;
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Não foi possível salvar.";
      return msg === "DEMO_READONLY" ? null : msg;
    }
  }

  const opts = options ?? NO_OPTIONS;
  const maxAlt = opts.grades.find((g) => g.id === editing?.grade_level_id)?.max_alternatives ?? 5;

  return (
    <div className="pei-root">
      <p className="pei-crumb"><Link href={basePath}>← Construtor de provas</Link></p>
      <div className="prv-head">
        <div>
          <h1>Banco de questões</h1>
          <p>
            Banco compartilhado entre os professores da unidade. Salve questões com a habilidade da BNCC, o componente
            curricular e o ano para reutilizar em qualquer prova.
          </p>
        </div>
        <button type="button" className="pei-btn pei-btn-primary" onClick={() => setPicking(true)} disabled={isSuper || !options}
          title={isSuper ? "Para salvar no banco, entre como alguém da unidade." : undefined}>
          + Nova questão
        </button>
      </div>

      <BankFilterBar f={f} set={(p) => setF((x) => ({ ...x, ...p }))} options={opts} />

      {error ? (
        <div className="pei-state">
          <div className="ic">⚠️</div>
          <h2>Não foi possível carregar</h2>
          <p>{error}</p>
          <button type="button" className="pei-btn pei-btn-primary" onClick={() => setReload((n) => n + 1)}>Tentar de novo</button>
        </div>
      ) : loading && !items.length ? (
        <><div className="pei-skel" /><div className="pei-skel" /></>
      ) : !items.length ? (
        <div className="pei-state">
          <div className="ic">📚</div>
          <h2>{filtered && all > 0 ? "Nenhuma questão encontrada" : "O banco ainda está vazio"}</h2>
          <p>
            {filtered && all > 0
              ? `Nenhuma questão com esses filtros. O banco tem ${all} quest${all === 1 ? "ão" : "ões"} — ajuste a busca ou limpe os filtros acima para ver tudo.`
              : "Clique em “+ Nova questão” ou, no editor da prova, use a ⭐ de uma questão para salvá-la aqui. As questões geradas com IA só entram no banco pela ⭐."}
          </p>
          {options && <BankGroupsHint groups={groups} options={options} set={(p) => setF((x) => ({ ...x, ...p }))} />}
        </div>
      ) : (
        <div className="prv-list">
          <p className="pei-hint2" style={{ marginTop: 0 }}>{total} quest{total === 1 ? "ão" : "ões"}</p>
          {items.map((it) => {
            const ans = answerOf(it.question);
            return (
              <article key={it.id} className="prv-bcard">
                <QuestionMeta q={it.question} warnings={false}>{it.mine && <span className="prv-inbank">Sua questão</span>}</QuestionMeta>
                {it.question.support_text && <p className="prv-qx" style={{ marginTop: 0 }}>{it.question.support_text}</p>}
                <p className="prv-qp">{it.question.prompt}</p>
                <QuestionSummary q={it.question} />
                {ans && <p className="prv-ans">Gabarito: {ans}</p>}
                <div className="ft">
                  <span>
                    {it.subject_name} · {it.grade_name} · {it.creator_name ?? "—"} · {usesLabel(it.usage_count)} · {fmtDate(it.updated_at)}
                    {isSuper ? ` · ${it.school_name}` : ""}
                  </span>
                  <div className="pei-acts">
                    {!isSuper && <button type="button" className="txt" onClick={() => setUsing(it)}>Usar na prova</button>}
                    {it.can_edit && (
                      <>
                        <button type="button" className="txt" onClick={() => setEditing({ item: it, q: normalizeQuestion(it.question), subject_id: it.subject_id, grade_level_id: it.grade_level_id })}>Editar</button>
                        <button type="button" title="Remover do banco" aria-label="Remover do banco" onClick={() => remover(it)}>🗑️</button>
                      </>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
          {more && <button type="button" className="pei-btn" style={{ alignSelf: "center" }} onClick={more}>Carregar mais</button>}
          {loading && <div className="pei-skel" />}
        </div>
      )}

      {picking && (
        <KindPicker onClose={() => setPicking(false)} onPick={(k: QuestionKind) => {
          setPicking(false);
          setEditing({ item: null, q: newQuestion(k), subject_id: f.subject_id, grade_level_id: f.grade_level_id });
        }} />
      )}
      {editing && (
        <QuestionForm key={editing.q.id} initial={editing.q} number={1} maxAlternatives={maxAlt}
          title={editing.item ? "Editar questão do banco" : "Nova questão no banco"} saveLabel={editing.item ? "Salvar alterações" : "Salvar no banco"}
          onSave={salvar} onClose={() => setEditing(null)}
          extra={
            <div className="pei-c2">
              <div>
                <label className="pei-fl" htmlFor="prv-bk-subj">Componente curricular <span className="req">*</span></label>
                <select id="prv-bk-subj" value={editing.subject_id} onChange={(e) => setEditing({ ...editing, subject_id: e.target.value })}>
                  <option value="">Escolha…</option>
                  {editing.item && !opts.subjects.some((s) => s.id === editing.subject_id) && <option value={editing.subject_id}>{editing.item.subject_name}</option>}
                  {opts.subjects.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
              </div>
              <div>
                <label className="pei-fl" htmlFor="prv-bk-grade">Ano ou série <span className="req">*</span></label>
                <select id="prv-bk-grade" value={editing.grade_level_id} onChange={(e) => setEditing({ ...editing, grade_level_id: e.target.value })}>
                  <option value="">Escolha…</option>
                  {editing.item && !opts.grades.some((g) => g.id === editing.grade_level_id) && <option value={editing.grade_level_id}>{editing.item.grade_name}</option>}
                  {opts.grades.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
                </select>
              </div>
            </div>
          } />
      )}
      {using && <UseInExamModal item={using} onClose={() => setUsing(null)} onDone={(examId) => { setUsing(null); router.push(`${basePath}/${examId}`); }} />}
    </div>
  );
}

/** "Usar na prova": escolhe uma prova e copia a questão para o fim dela. */
function UseInExamModal({ item, onClose, onDone }: { item: BankItem; onClose: () => void; onDone: (examId: string) => void }) {
  const [exams, setExams] = useState<ExamListRow[] | null>(null);
  const [locked, setLocked] = useState(0); // enviadas ou aprovadas: não dá para editar
  const [err, setErr] = useState<string | null>(null);
  const [chosen, setChosen] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    construtorProvasApi.list()
      .then((l) => {
        if (!alive) return;
        const all = Array.isArray(l) ? l : [];
        const open = all.filter((e) => !e.locked);
        setExams(open);
        setLocked(all.length - open.length);
      })
      .catch((e) => { if (alive) setErr(e instanceof Error ? e.message : "Não foi possível carregar as provas."); });
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && !busy) onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, busy]);

  async function inserir() {
    if (!chosen) { setErr("Escolha a prova."); return; }
    setBusy(true); setErr(null);
    try {
      const ex = await construtorProvasApi.get(chosen);
      if (ex.questions.length >= 100) throw new Error("Essa prova já tem 100 questões.");
      await construtorProvasApi.save(chosen, {
        title: ex.title, subject_id: ex.subject_id, grade_level_id: ex.grade_level_id, class_id: ex.class_id,
        exam_date: ex.exam_date, instructions: ex.instructions, version: ex.version,
        questions: [...ex.questions, cloneQuestion(normalizeQuestion(item.question))],
      });
      bancoQuestoesApi.used([item.id]).catch(() => { /* só a contagem de usos */ });
      notify("Questão inserida no fim da prova.", "success");
      onDone(chosen);
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Não foi possível inserir.";
      if (msg !== "DEMO_READONLY") setErr(msg);
      setBusy(false);
    }
  }

  const same = exams?.filter((e) => e.subject_name === item.subject_name) ?? [];
  const others = exams?.filter((e) => e.subject_name !== item.subject_name) ?? [];

  return (
    <div className="pei-ovl" onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) onClose(); }}>
      <div className="pei-mdl" role="dialog" aria-modal="true" aria-labelledby="prv-use-t">
        <div className="pei-mh">
          <div>
            <p className="kk">Usar na prova</p>
            <h2 id="prv-use-t">Escolha em qual prova esta questão será inserida</h2>
            <p>A questão é copiada para o fim da prova — editá-la na prova não altera o banco.</p>
          </div>
          <button type="button" className="x" onClick={onClose} aria-label="Fechar" disabled={busy}>×</button>
        </div>
        <div className="pei-mb">
          {!exams && !err ? <div className="pei-skel" /> : exams && exams.length === 0 ? (
            <p className="pei-hint2">{locked > 0
              ? "Todas as provas estão enviadas ou aprovadas pela coordenação. Reabra uma (ou cancele o envio) ou crie outra no Construtor de provas."
              : "Você ainda não tem provas. Crie uma no Construtor de provas."}</p>
          ) : exams && (
            <div>
              <label className="pei-fl" htmlFor="prv-use-ex">Prova</label>
              <select id="prv-use-ex" value={chosen} onChange={(e) => { setErr(null); setChosen(e.target.value); }}>
                <option value="">Escolha…</option>
                {same.length > 0 && <optgroup label={item.subject_name}>{same.map((e) => <option key={e.id} value={e.id}>{e.title} — {e.class_name ?? e.grade_name}</option>)}</optgroup>}
                {others.length > 0 && <optgroup label="Outros componentes">{others.map((e) => <option key={e.id} value={e.id}>{e.title} — {e.subject_name}</option>)}</optgroup>}
              </select>
              {locked > 0 && <p className="pei-hint2">Provas enviadas ou aprovadas pela coordenação não aparecem aqui.</p>}
            </div>
          )}
          {err && <p className="pei-err" role="alert">{err}</p>}
        </div>
        <div className="pei-mf">
          <span className="note" />
          <div className="prv-mfoot">
            <button type="button" className="pei-btn" onClick={onClose} disabled={busy}>Cancelar</button>
            <button type="button" className="pei-btn pei-btn-primary" onClick={inserir} disabled={busy || !chosen}>{busy ? "Inserindo…" : "Inserir na prova"}</button>
          </div>
        </div>
      </div>
    </div>
  );
}
