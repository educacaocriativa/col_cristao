"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { construtorProvasApi } from "../../../_lib/api";
import { notify } from "../../../_lib/notify";
import {
  REVIEW_ITEMS, fmtDate, normalizeQuestion, type AdaptStudent, type ExamDetail, type ExamQuestion,
} from "../../../_lib/construtorProvas";
import { QuestionMeta, QuestionSummary } from "./QuestionPreview";

const errMsg = (e: unknown, fb: string) => (e instanceof Error ? e.message : fb);

// ── Prova original: alunos com PEI ───────────────────────────
/**
 * Lista os alunos com PEI (da turma da prova, ou da unidade quando a prova não
 * tem turma) e gera a versão adaptada de cada um. `beforeAdapt` salva a prova
 * antes, para a IA adaptar o que está na tela.
 */
export function AdaptationsSection({ examId, basePath, hasQuestions, beforeAdapt, locked, nudge }: {
  examId: string;
  /** Acabou de importar questões: chama a atenção para gerar as versões adaptadas. */
  nudge?: number;
  /** Prova enviada ou aprovada: não gera nem regera versões. */
  locked?: boolean;
  basePath: string;
  hasQuestions: boolean;
  beforeAdapt: () => Promise<boolean>;
}) {
  const [students, setStudents] = useState<AdaptStudent[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  useEffect(() => {
    let ok = true;
    construtorProvasApi.adaptations(examId)
      .then((r) => { if (ok) { setStudents(r.students); setError(null); } })
      .catch((e) => { if (ok) setError(errMsg(e, "Não foi possível carregar os alunos com PEI.")); });
    return () => { ok = false; };
  }, [examId, reload]);

  const sectionRef = useRef<HTMLElement>(null);
  const hasStudents = !!students?.length;
  useEffect(() => {
    if (nudge && hasStudents) sectionRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [nudge, hasStudents]);

  async function gerar(s: AdaptStudent) {
    if (busy) return;
    if (s.adapted_id && !window.confirm(`Gerar de novo a versão de ${s.name}? A versão atual será substituída (as edições feitas nela se perdem) e precisará de nova revisão.`)) return;
    setBusy(s.id);
    try {
      if (!(await beforeAdapt())) return;
      const r = await construtorProvasApi.adapt(examId, s.id);
      if (!alive.current) return;
      notify(`Versão adaptada de ${s.name} ${r.replaced ? "gerada de novo" : "criada"}. Abra para revisar antes de imprimir.`, "success");
      setReload((n) => n + 1);
    } catch (e) {
      if (!(e instanceof Error && e.message === "DEMO_READONLY")) notify(errMsg(e, "Não foi possível adaptar a prova."), "error");
    } finally {
      if (alive.current) setBusy(null);
    }
  }

  return (
    <section ref={sectionRef} className={`pei-card${nudge && hasStudents ? " prv-nudge" : ""}`} aria-labelledby="prv-adapt-t">
      <div className="pei-ch">
        <span className="b">🧩</span><h2 id="prv-adapt-t">Provas adaptadas (PEI)</h2>
        <span className="hint">{"// uma versão por aluno, revisada por você"}</span>
      </div>
      <div className="pei-cb">
        {error ? (
          <div className="prv-msg err" role="alert">{error}
            <button type="button" className="pei-btn" onClick={() => setReload((n) => n + 1)}>Tentar de novo</button>
          </div>
        ) : !students ? <div className="pei-skel" /> : students.length === 0 ? (
          <div className="prv-empty">Nenhum aluno com PEI para esta prova. Quando a turma tiver alunos com PEI, eles aparecem aqui.</div>
        ) : (
          <>
            <p className="pei-hint2" style={{ marginTop: 0, marginBottom: 10 }}>
              A IA reescreve o texto das questões conforme o PEI; o gabarito, os valores e a BNCC vêm da prova original.
              O nome do aluno e os textos do PEI não são enviados à IA. Leva de 30 segundos a 2 minutos por aluno.
            </p>
            {!!nudge && !locked && <p className="prv-msg" style={{ marginTop: 0, marginBottom: 10 }}>📷 Questões importadas. Confira a prova acima e depois gere a versão adaptada de cada aluno com PEI.</p>}
            {locked && <p className="pei-hint2" style={{ marginTop: 0, marginBottom: 10 }}>🔒 A prova está enviada ou aprovada pela coordenação: as versões adaptadas ficam travadas. Para gerar ou mudar, reabra (ou cancele o envio) primeiro.</p>}
            <ul className="prv-adl">
              {students.map((s) => (
                <li key={s.id}>
                  <div className="who">
                    <b>{s.name}</b>
                    <span className="prv-sub">{[s.classes, s.conditions.join(", ") || "sem diagnóstico", `perfil ${s.perfil}`].filter(Boolean).join(" · ")}</span>
                  </div>
                  {s.adapted_id && (s.review_ok
                    ? <span className="prv-chip ok">✓ revisada</span>
                    : <span className="prv-chip warn">revisão pendente</span>)}
                  <div className="acts">
                    {s.adapted_id && <Link className="pei-btn" href={`${basePath}/${s.adapted_id}`}>Abrir</Link>}
                    {!locked && <button type="button" className="pei-btn pei-btn-primary" disabled={!!busy || !hasQuestions}
                      title={hasQuestions ? undefined : "Adicione questões antes de adaptar."}
                      onClick={() => void gerar(s)}>
                      {busy === s.id ? "Adaptando…" : s.adapted_id ? "Gerar de novo" : "✨ Gerar versão adaptada"}
                    </button>}
                  </div>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </section>
  );
}

// ── Versão adaptada: faixa do aluno ──────────────────────────
export function AdaptedBanner({ exam, basePath }: { exam: ExamDetail; basePath: string }) {
  const plan = exam.adaptation?.plan;
  return (
    <section className="prv-adbanner" aria-label="Versão adaptada">
      <div>
        <p className="kk">Versão adaptada {exam.adaptation ? `— perfil ${exam.adaptation.perfil_label}` : ""}</p>
        <p className="nm">{exam.student_name ?? "Aluno"}</p>
        <p className="prv-sub">
          {plan?.conditions.length ? plan.conditions.join(", ") : "Sem diagnóstico registrado"}
          {exam.base_exam_id
            ? <> · original: <Link href={`${basePath}/${exam.base_exam_id}`}>{exam.base_title ?? "abrir prova original"}</Link></>
            : " · a prova original foi excluída"}
        </p>
      </div>
      {plan && plan.flags.length > 0 && (
        <div className="flags">
          <p className="kk">Orientações de aplicação</p>
          <ul>{plan.flags.map((f) => <li key={f}>{f}</li>)}</ul>
        </div>
      )}
    </section>
  );
}

// ── Versão adaptada: revisão obrigatória ─────────────────────
/** JSON com as chaves em ordem (a ordem muda quando a questão passa por normalizeQuestion). */
const canon = (v: unknown): string => {
  if (Array.isArray(v)) return `[${v.map(canon).join(",")}]`;
  if (v && typeof v === "object") return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canon((v as Record<string, unknown>)[k])}`).join(",")}}`;
  return JSON.stringify(v) ?? "null";
};
const same = (a: ExamQuestion | undefined, b: ExamQuestion | null) => !!a && !!b && canon(normalizeQuestion(a)) === canon(normalizeQuestion(b));

/**
 * Original × adaptada, questão a questão, e a declaração de revisão.
 * A impressão só libera depois de revisar a versão salva; qualquer edição
 * depois disso pede nova revisão.
 */
export function ReviewCard({ exam, conflict, onReload, questions, version, reviewedVersion, dirty, saving, save, onRestore, onReviewed, roteiro, onRoteiro, locked }: {
  exam: ExamDetail;
  /** Original enviada ou aprovada: a versão adaptada não muda (revisar continua valendo). */
  locked?: boolean;
  /** A prova mudou em outra tela: não dá para salvar nem revisar até recarregar. */
  conflict: boolean;
  onReload: () => void;
  questions: ExamQuestion[];
  version: number;
  reviewedVersion: number | null;
  dirty: boolean;
  saving: boolean;
  /** Salva e devolve a versão salva (null se não salvou). */
  save: () => Promise<number | null>;
  onRestore: (original: ExamQuestion) => void;
  onReviewed: (version: number, at: string) => void;
  /** Roteiro editável, um passo por linha. */
  roteiro: string;
  onRoteiro: (text: string) => void;
}) {
  const report = exam.adaptation?.report;
  const [checks, setChecks] = useState<boolean[]>(() => REVIEW_ITEMS.map(() => false));
  const [busy, setBusy] = useState(false);
  const ok = reviewedVersion != null && reviewedVersion === version && !dirty;
  const stale = reviewedVersion != null && !ok;
  const all = checks.every(Boolean);

  async function confirmar() {
    if (!all || busy || conflict) return;
    setBusy(true);
    try {
      let v = version;
      if (dirty) {
        const saved = await save();
        if (saved == null) return;
        v = saved;
      }
      const r = await construtorProvasApi.review(exam.id, v);
      onReviewed(v, r.reviewed_at);
      setChecks(REVIEW_ITEMS.map(() => false));
      notify("Revisão registrada. A impressão está liberada.", "success");
    } catch (e) {
      if (!(e instanceof Error && e.message === "DEMO_READONLY")) notify(errMsg(e, "Não foi possível registrar a revisão."), "error");
    } finally { setBusy(false); }
  }

  const changes = report?.changes ?? [];
  const byId = new Map(questions.map((q) => [q.id, q]));
  const signif = changes.filter((c) => c.significant).length;

  return (
    <section className={`pei-card prv-review${ok ? " ok" : ""}`} aria-labelledby="prv-rev-t">
      <div className="pei-ch">
        <span className="b">{ok ? "✅" : "🔎"}</span><h2 id="prv-rev-t">Revisão obrigatória</h2>
        <span className={`prv-chip ${ok ? "ok" : "warn"}`} style={{ marginLeft: "auto" }}>
          {ok ? "revisada — impressão liberada" : stale ? "a prova mudou — revise de novo" : "pendente — impressão bloqueada"}
        </span>
      </div>
      <div className="pei-cb">
        {ok && exam.reviewed_at && (
          <p className="pei-hint2" style={{ marginTop: 0 }}>
            Revisada{exam.reviewed_by_name ? ` por ${exam.reviewed_by_name}` : ""} em {fmtDate(exam.reviewed_at)}. Se editar a prova, será preciso revisar de novo.
          </p>
        )}
        {report?.summary && <p className="prv-rsum">{report.summary}</p>}
        {signif > 0 && (
          <div className="prv-msg" style={{ marginBottom: 10 }}>
            ⚠ {signif} mudança{signif === 1 ? " significativa" : "s significativas"} (muda o que é avaliado). Confira com atenção: precisa estar prevista no PEI.
          </div>
        )}
        {report && report.notes.length > 0 && (
          <div className="prv-notes">
            <p className="kk">Confira na revisão</p>
            <ul>{report.notes.map((n) => <li key={n}>{n}</li>)}</ul>
          </div>
        )}
        <div className="prv-notes">
          <label className="kk" htmlFor="prv-roteiro">Roteiro “O que você vai fazer nesta prova” (sai no topo da folha do aluno)</label>
          <textarea id="prv-roteiro" className="prv-roteiro" value={roteiro} onChange={(e) => onRoteiro(e.target.value)} disabled={locked} rows={Math.min(8, Math.max(3, roteiro.split("\n").length + 1))}
            placeholder={"Um passo por linha. Ex.:\nLeia cada questão com calma.\nResponda uma de cada vez."} />
          <p className="pei-hint2" style={{ marginTop: 4 }}>Um passo por linha, até 8. Deixe em branco para não imprimir o roteiro. Mudou as questões? Confira se o roteiro ainda bate.</p>
        </div>

        {changes.length > 0 && (
          <ol className="prv-cmp" aria-label="Original e adaptada, por questão">
            {changes.map((c, i) => {
              const cur = byId.get(c.id);
              const restored = same(cur, c.original);
              return (
                <li key={c.id}>
                  <div className="hd">
                    <b>Questão {i + 1} da original</b>
                    {c.significant && !restored && <span className="prv-chip warn">significativa</span>}
                    {c.removed && !cur && <span className="prv-chip bad">removida</span>}
                    {restored && <span className="prv-chip">igual à original</span>}
                    {!cur && !c.removed && <span className="prv-chip bad">excluída nesta versão</span>}
                    {c.original && !restored && (
                      <button type="button" className="pei-btn" disabled={locked} onClick={() => onRestore(c.original!)}>↺ Restaurar original</button>
                    )}
                  </div>
                  {c.change && !restored && <p className="why">{c.change}</p>}
                  <div className="cols">
                    <div>
                      <p className="kk">Original</p>
                      {c.original ? <QBox q={c.original} /> : <p className="prv-sub">—</p>}
                    </div>
                    <div>
                      <p className="kk">Adaptada (como está agora)</p>
                      {cur ? <QBox q={cur} /> : <p className="prv-sub">{c.removed ? "Removida pela adaptação." : "Não está mais na prova."}</p>}
                    </div>
                  </div>
                </li>
              );
            })}
          </ol>
        )}

        <fieldset className="prv-decl" disabled={busy}>
          <legend>Declaro que revisei esta versão adaptada antes de usá-la com estudantes</legend>
          {REVIEW_ITEMS.map((t, i) => (
            <label key={t}>
              <input type="checkbox" checked={checks[i]} onChange={(e) => setChecks((c) => c.map((x, j) => (j === i ? e.target.checked : x)))} />
              <span>{t}</span>
            </label>
          ))}
          {conflict && (
            <div className="prv-msg err" role="alert" style={{ marginTop: 8 }}>
              Esta versão foi gerada de novo ou alterada em outra tela. Recarregue para revisar a versão atual — o que você mudou aqui depois disso não foi salvo.
              <button type="button" className="pei-btn" onClick={onReload}>Recarregar</button>
            </div>
          )}
          <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", marginTop: 8 }}>
            <button type="button" className="pei-btn pei-btn-primary" disabled={!all || busy || saving || conflict} onClick={() => void confirmar()}>
              {busy ? "Registrando…" : ok ? "Revisar de novo" : "Confirmar revisão e liberar impressão"}
            </button>
            {!all && <span className="pei-hint2" style={{ margin: 0 }}>Marque os {REVIEW_ITEMS.length} itens para confirmar.</span>}
            {dirty && all && !conflict && <span className="pei-hint2" style={{ margin: 0 }}>As alterações serão salvas antes.</span>}
          </div>
        </fieldset>
      </div>
    </section>
  );
}

function QBox({ q }: { q: ExamQuestion }) {
  return (
    <div className="box">
      <QuestionMeta q={q} warnings={false} />
      <p className="prv-qp">{q.prompt}</p>
      {q.support_text.trim() && <p className="prv-qx">Texto de apoio: {q.support_text}</p>}
      <QuestionSummary q={q} />
      {q.steps?.length > 0 && <p className="prv-qx">Passo a passo: {q.steps.map((s, i) => `${i + 1}. ${s}`).join("  ")}</p>}
    </div>
  );
}
