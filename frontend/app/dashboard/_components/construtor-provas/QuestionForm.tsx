"use client";

import { useEffect, useRef, useState } from "react";
import { peiApi } from "../../../_lib/api";
import {
  BLOOM_LEVELS, KIND_ICON, KIND_LABELS, KIND_ORDER, LIMITS, letter, newQuestion, questionProblem,
  type BloomLevel, type ExamQuestion, type QuestionKind,
} from "../../../_lib/construtorProvas";

/** Escolha do tipo ao adicionar questão. */
export function KindPicker({ onPick, onClose }: { onPick: (k: QuestionKind) => void; onClose: () => void }) {
  useEscape(onClose);
  return (
    <div className="pei-ovl" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="pei-mdl" role="dialog" aria-modal="true" aria-labelledby="prv-kind-t">
        <div className="pei-mh">
          <div>
            <p className="kk">Adicionar questão</p>
            <h2 id="prv-kind-t">Qual o tipo da questão?</h2>
          </div>
          <button type="button" className="x" onClick={onClose} aria-label="Fechar">×</button>
        </div>
        <div className="pei-mb">
          <div className="prv-kinds">
            {KIND_ORDER.map((k) => (
              <button key={k} type="button" onClick={() => onPick(k)}>
                <span className="ic" aria-hidden>{KIND_ICON[k]}</span>{KIND_LABELS[k]}
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

function useEscape(fn: () => void) {
  const ref = useRef(fn);
  useEffect(() => { ref.current = fn; });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") ref.current(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
}

const parseWords = (s: string) => s.split(",").map((w) => w.trim()).filter(Boolean);

/**
 * Formulário de uma questão (novo ou edição). Trabalha numa cópia; só devolve
 * ao clicar em "Salvar questão". `number` é a posição na prova (para mensagens).
 */
export default function QuestionForm({
  initial, number, maxAlternatives, onSave, onClose, title, extra, saveLabel = "Salvar questão", withSteps = false,
}: {
  initial: ExamQuestion;
  number: number;
  maxAlternatives: number;
  /** Devolve uma mensagem para mostrar quando não der para salvar. */
  onSave: (q: ExamQuestion) => void | string | null | Promise<void | string | null>;
  onClose: () => void;
  title?: string;
  /** Campos extras no topo (ex.: componente e ano, no banco). */
  extra?: React.ReactNode;
  saveLabel?: string;
  /** Mostra o campo "Passo a passo" (prova adaptada). */
  withSteps?: boolean;
}) {
  const [q, setQ] = useState<ExamQuestion>(initial);
  const [words, setWords] = useState(initial.hidden_words.join(", "));
  const [stepsText, setStepsText] = useState((initial.steps ?? []).join("\n"));
  const showSteps = withSteps || (initial.steps ?? []).length > 0;
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const changed = useRef(false);
  const set = (p: Partial<ExamQuestion>) => { changed.current = true; setErr(null); setQ((x) => ({ ...x, ...p })); };

  const close = () => {
    if (changed.current && !window.confirm("Descartar as alterações desta questão?")) return;
    onClose();
  };
  useEscape(close);

  function trocarTipo(kind: QuestionKind) {
    const base = newQuestion(kind, maxAlternatives);
    set({
      kind,
      alternatives: kind === "multiple_choice" ? (q.alternatives.length ? q.alternatives : base.alternatives) : [],
      true_false_items: kind === "true_false" ? (q.true_false_items.length ? q.true_false_items : base.true_false_items) : [],
      sub_questions: kind === "multiple_questions" ? (q.sub_questions.length ? q.sub_questions : base.sub_questions) : [],
      response_lines: base.response_lines,
    });
  }

  async function salvar(e: React.FormEvent) {
    e.preventDefault();
    const hidden = q.kind === "complete" ? parseWords(words) : [];
    const out: ExamQuestion = {
      ...q,
      prompt: q.prompt.trim(),
      hidden_words: hidden,
      alternatives: q.alternatives.map((a) => ({ ...a, text: a.text.trim() })),
      true_false_items: q.true_false_items.map((t) => ({ ...t, text: t.text.trim() })),
      sub_questions: q.sub_questions.map((s) => ({ text: s.text.trim(), answer: s.answer.trim() })),
      steps: showSteps ? stepsText.split("\n").map((x) => x.trim()).filter(Boolean) : (q.steps ?? []),
    };
    if (!out.prompt) { setErr("Escreva o enunciado."); return; }
    if (hidden.length > LIMITS.hidden) { setErr(`No máximo ${LIMITS.hidden} palavras ocultas.`); return; }
    if (out.steps.length > 6) { setErr("No máximo 6 passos (um por linha)."); return; }
    if (out.steps.some((x) => x.length > 300)) { setErr("Cada passo aceita no máximo 300 caracteres."); return; }
    if (hidden.some((w) => w.length > LIMITS.hiddenWord)) { setErr(`Cada palavra oculta aceita no máximo ${LIMITS.hiddenWord} caracteres.`); return; }
    const problem = questionProblem(out, number);
    if (problem) { setErr(problem.replace(/^Questão \d+: /, "")); return; }
    setBusy(true);
    try {
      const msg = await onSave(out);
      if (msg) setErr(msg);
    } finally { setBusy(false); }
  }

  const hasLines = q.kind === "short_answer" || q.kind === "discursive";
  const fl = (htmlFor: string, text: string, opt = false) => (
    <label className="pei-fl" htmlFor={htmlFor}>{text}{opt && <span style={{ fontWeight: 400 }}> (opcional)</span>}</label>
  );

  return (
    <div className="pei-ovl" onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}>
      <form className="pei-mdl prv-wide" role="dialog" aria-modal="true" aria-labelledby="prv-q-t" onSubmit={salvar} noValidate>
        <div className="pei-mh">
          <div>
            <p className="kk">{title ?? `Questão ${number}`}</p>
            <h2 id="prv-q-t">{KIND_LABELS[q.kind]}</h2>
          </div>
          <button type="button" className="x" onClick={close} aria-label="Fechar">×</button>
        </div>
        <div className="pei-mb">
          {extra}
          <div className="pei-c3">
            <div>
              {fl("prv-q-kind", "Tipo")}
              <select id="prv-q-kind" value={q.kind} onChange={(e) => trocarTipo(e.target.value as QuestionKind)}>
                {KIND_ORDER.map((k) => <option key={k} value={k}>{KIND_LABELS[k]}</option>)}
              </select>
            </div>
            <div>
              {fl("prv-q-val", "Valor da atividade", true)}
              <input id="prv-q-val" type="number" min={0} max={1000} step="0.1" value={q.value ?? ""}
                onChange={(e) => set({ value: e.target.value === "" ? null : Math.max(0, Number(e.target.value)) })} placeholder="Ex.: 2" />
            </div>
            <div>
              {fl("prv-q-bloom", "Nível de Bloom", true)}
              <select id="prv-q-bloom" value={q.bloom} onChange={(e) => set({ bloom: e.target.value as BloomLevel | "" })}>
                <option value="">—</option>
                {BLOOM_LEVELS.map((b) => <option key={b} value={b}>{b}</option>)}
              </select>
            </div>
          </div>

          <div>
            {fl("prv-q-prompt", "Enunciado")}
            <textarea id="prv-q-prompt" value={q.prompt} maxLength={LIMITS.prompt} autoFocus
              onChange={(e) => set({ prompt: e.target.value })} placeholder="Escreva a pergunta como o aluno vai ler." />
          </div>
          <div>
            {fl("prv-q-sup", "Texto de apoio", true)}
            <textarea id="prv-q-sup" value={q.support_text} maxLength={LIMITS.support} style={{ minHeight: 60 }}
              onChange={(e) => set({ support_text: e.target.value })} placeholder="Trecho, poema, dados de uma tabela… Sai num quadro antes da questão." />
          </div>

          {q.kind === "multiple_choice" && (
            <fieldset>
              <legend className="pei-fl">Alternativas (marque a correta)</legend>
              {q.alternatives.map((a, i) => (
                <div className="prv-row" key={i}>
                  <span className="lt">{letter(i)})</span>
                  <input type="text" value={a.text} maxLength={LIMITS.alternative} aria-label={`Alternativa ${letter(i)}`}
                    onChange={(e) => set({ alternatives: q.alternatives.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)) })} />
                  <label className="rad">
                    <input type="radio" name="prv-correct" checked={a.correct}
                      onChange={() => set({ alternatives: q.alternatives.map((x, j) => ({ ...x, correct: j === i })) })} />
                    correta
                  </label>
                  <button type="button" className="pei-rm" aria-label={`Remover alternativa ${letter(i)}`} disabled={q.alternatives.length <= 2}
                    onClick={() => set({ alternatives: q.alternatives.filter((_, j) => j !== i) })}>×</button>
                </div>
              ))}
              {q.alternatives.length < LIMITS.alternatives && (
                <button type="button" className="pei-addbtn" onClick={() => set({ alternatives: [...q.alternatives, { text: "", correct: false }] })}>+ Alternativa</button>
              )}
              {q.alternatives.length > maxAlternatives && (
                <p className="pei-hint2">Para este ano, o recomendado é até {maxAlternatives} alternativas.</p>
              )}
            </fieldset>
          )}

          {q.kind === "true_false" && (
            <fieldset>
              <legend className="pei-fl">Afirmações (V ou F)</legend>
              {q.true_false_items.map((t, i) => (
                <div className="prv-row" key={i}>
                  <span className="lt">{i + 1}.</span>
                  <input type="text" value={t.text} maxLength={LIMITS.alternative} aria-label={`Afirmação ${i + 1}`}
                    onChange={(e) => set({ true_false_items: q.true_false_items.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)) })} />
                  <select value={t.value} aria-label={`Resposta da afirmação ${i + 1}`}
                    onChange={(e) => set({ true_false_items: q.true_false_items.map((x, j) => (j === i ? { ...x, value: e.target.value as "V" | "F" } : x)) })}>
                    <option value="V">V</option>
                    <option value="F">F</option>
                  </select>
                  <button type="button" className="pei-rm" aria-label={`Remover afirmação ${i + 1}`} disabled={q.true_false_items.length <= 1}
                    onClick={() => set({ true_false_items: q.true_false_items.filter((_, j) => j !== i) })}>×</button>
                </div>
              ))}
              {q.true_false_items.length < LIMITS.tf && (
                <button type="button" className="pei-addbtn" onClick={() => set({ true_false_items: [...q.true_false_items, { text: "", value: "V" }] })}>+ Afirmação</button>
              )}
            </fieldset>
          )}

          {q.kind === "multiple_questions" && (
            <fieldset>
              <legend className="pei-fl">Perguntas (a, b, c…)</legend>
              {q.sub_questions.map((s, i) => (
                <div className="prv-row" key={i} style={{ alignItems: "flex-start" }}>
                  <span className="lt" style={{ lineHeight: "40px" }}>{letter(i)})</span>
                  <div className="prv-sub2">
                    <input type="text" value={s.text} maxLength={LIMITS.subText} aria-label={`Pergunta ${letter(i)}`} placeholder="Pergunta"
                      onChange={(e) => set({ sub_questions: q.sub_questions.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)) })} />
                    <input type="text" value={s.answer} maxLength={LIMITS.subAnswer} aria-label={`Gabarito da pergunta ${letter(i)}`} placeholder="Gabarito (opcional)"
                      onChange={(e) => set({ sub_questions: q.sub_questions.map((x, j) => (j === i ? { ...x, answer: e.target.value } : x)) })} />
                  </div>
                  <button type="button" className="pei-rm" aria-label={`Remover pergunta ${letter(i)}`} disabled={q.sub_questions.length <= 1}
                    onClick={() => set({ sub_questions: q.sub_questions.filter((_, j) => j !== i) })}>×</button>
                </div>
              ))}
              {q.sub_questions.length < LIMITS.sub && (
                <button type="button" className="pei-addbtn" onClick={() => set({ sub_questions: [...q.sub_questions, { text: "", answer: "" }] })}>+ Pergunta</button>
              )}
            </fieldset>
          )}

          {q.kind === "complete" && (
            <>
              <div>
                {fl("prv-q-ct", "Texto para completar (use ___ nas lacunas)")}
                <textarea id="prv-q-ct" value={q.complete_text} maxLength={LIMITS.complete}
                  onChange={(e) => set({ complete_text: e.target.value })} placeholder="Ex.: A água ferve a ___ graus Celsius." />
              </div>
              <div>
                {fl("prv-q-hw", "Palavras ocultas (separadas por vírgula)", true)}
                <input id="prv-q-hw" type="text" value={words} onChange={(e) => { changed.current = true; setErr(null); setWords(e.target.value); }}
                  placeholder="Ex.: numerador, denominador" />
                <p className="pei-hint2">Na folha do aluno, cada palavra oculta vira uma lacuna. No gabarito, ela aparece no lugar.</p>
              </div>
            </>
          )}

          {(hasLines || q.kind === "complete") && (
            <div>
              {fl("prv-q-ans", "Resposta esperada / gabarito", true)}
              <textarea id="prv-q-ans" value={q.expected_answer} maxLength={LIMITS.answer} style={{ minHeight: 60 }}
                onChange={(e) => set({ expected_answer: e.target.value })} />
            </div>
          )}

          {hasLines && (
            <div className="pei-c2">
              <div>
                {fl("prv-q-lines", "Linhas para a resposta")}
                <input id="prv-q-lines" type="number" min={0} max={LIMITS.lines} value={q.response_lines}
                  onChange={(e) => set({ response_lines: Math.min(LIMITS.lines, Math.max(0, Math.round(Number(e.target.value) || 0))) })} />
              </div>
              <div>
                {fl("prv-q-style", "Estilo do espaço")}
                <select id="prv-q-style" value={q.response_lines_blank ? "blank" : "lines"} onChange={(e) => set({ response_lines_blank: e.target.value === "blank" })}>
                  <option value="lines">Linhas visíveis (pauta)</option>
                  <option value="blank">Espaço em branco</option>
                </select>
              </div>
            </div>
          )}

          <div>
            <span className="pei-fl">Habilidades da BNCC <span style={{ fontWeight: 400 }}>(opcional)</span></span>
            <div className="pei-bncc">
              {q.skill_references.map((c) => (
                <span className="pei-hab" key={c}>{c}
                  <button type="button" aria-label={`Remover ${c}`} onClick={() => set({ skill_references: q.skill_references.filter((x) => x !== c) })}>×</button>
                </span>
              ))}
              {q.skill_references.length < LIMITS.bncc && (
                <BnccInput onAdd={(code) => {
                  const c = code.trim().toUpperCase();
                  if (!/^[A-Z0-9]{4,15}$/.test(c)) { setErr("Código BNCC inválido (ex.: EF04MA06)."); return; }
                  if (!q.skill_references.includes(c)) set({ skill_references: [...q.skill_references, c] });
                }} />
              )}
            </div>
          </div>

          {showSteps && (
            <div>
              {fl("prv-q-steps", "Passo a passo", true)}
              <textarea id="prv-q-steps" value={stepsText} style={{ minHeight: 60 }}
                onChange={(e) => { changed.current = true; setErr(null); setStepsText(e.target.value); }}
                placeholder={"Um passo por linha. Ex.:\nLeia o texto.\nCircule a resposta."} />
              <p className="pei-hint">Sai num quadro antes da resposta, na folha do aluno. Até 6 passos.</p>
            </div>
          )}

          <div>
            {fl("prv-q-just", "Gabarito comentado", true)}
            <textarea id="prv-q-just" value={q.justification} maxLength={LIMITS.answer} style={{ minHeight: 60 }}
              onChange={(e) => set({ justification: e.target.value })} placeholder="Explique a resposta. Sai só na versão do professor." />
          </div>

          {err && <p className="pei-err" role="alert">{err}</p>}
        </div>
        <div className="pei-mf">
          <span className="note">Só a versão do professor mostra as respostas.</span>
          <div style={{ display: "flex", gap: 8 }}>
            <button type="button" className="pei-btn" onClick={close} disabled={busy}>Cancelar</button>
            <button type="submit" className="pei-btn pei-btn-primary" disabled={busy}>{busy ? "Salvando…" : saveLabel}</button>
          </div>
        </div>
      </form>
    </div>
  );
}

/** Campo de código BNCC com sugestões (mesma busca do PEI). */
export function BnccInput({ onAdd }: { onAdd: (code: string) => void }) {
  const [v, setV] = useState("");
  const [sug, setSug] = useState<{ q: string; items: { code: string; description: string }[] }>({ q: "", items: [] });
  const [focus, setFocus] = useState(false);
  const term = v.trim();

  useEffect(() => {
    if (term.length < 2) return;
    let alive = true;
    const t = window.setTimeout(() => {
      peiApi.bncc(term)
        .then((items) => { if (alive) setSug({ q: term, items: Array.isArray(items) ? items : [] }); })
        .catch(() => { /* sem sugestão: digita o código */ });
    }, 250);
    return () => { alive = false; window.clearTimeout(t); };
  }, [term]);

  const items = focus && term.length >= 2 && sug.q === term ? sug.items : [];
  const commit = (code: string) => { if (code.trim()) onAdd(code); setV(""); };

  return (
    <>
      <input className="pei-habin" type="text" value={v} onChange={(e) => setV(e.target.value)}
        onFocus={() => setFocus(true)} onBlur={() => window.setTimeout(() => setFocus(false), 150)}
        onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); commit(v); } }}
        placeholder="+ EF04MA06 ou palavra-chave" aria-label="Adicionar código BNCC" />
      {items.length > 0 && (
        <div className="pei-sug" role="listbox">
          {items.map((s) => (
            <button key={s.code} type="button" role="option" aria-selected={false}
              onMouseDown={(e) => e.preventDefault()} onClick={() => commit(s.code)}>
              <b>{s.code}</b>{s.description.length > 140 ? `${s.description.slice(0, 140)}…` : s.description}
            </button>
          ))}
        </div>
      )}
    </>
  );
}
