"use client";

import { KIND_LABELS, completeParts, fmtValue, letter, questionWarnings, type ExamQuestion } from "../../../_lib/construtorProvas";

/** Etiquetas da questão: tipo, valor, BNCC, Bloom e avisos do que falta. */
export function QuestionMeta({ q, warnings = true, children }: { q: ExamQuestion; warnings?: boolean; children?: React.ReactNode }) {
  return (
    <div className="prv-qmeta">
      <span className="prv-kind">{KIND_LABELS[q.kind]}</span>
      {q.value != null && <span className="prv-val">valor {fmtValue(q.value)}</span>}
      {q.bloom && <span className="prv-bloom">Bloom: {q.bloom}</span>}
      {q.skill_references.map((c) => <span key={c} className="pei-hab">{c}</span>)}
      {warnings && questionWarnings(q).map((w) => <span key={w} className="prv-warn">⚠ {w}</span>)}
      {children}
    </div>
  );
}

/** Resumo do conteúdo da questão no cartão. */
export function QuestionSummary({ q }: { q: ExamQuestion }) {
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

/** Resposta esperada / gabarito, para conferir antes de inserir. */
export function answerOf(q: ExamQuestion): string {
  if (q.kind === "true_false") return q.true_false_items.map((t, i) => `${i + 1}. ${t.value}`).join("  ");
  if (q.kind === "multiple_questions") return q.sub_questions.map((s, i) => `${String.fromCharCode(97 + i)}) ${s.answer || "—"}`).join("\n");
  if (q.kind === "complete") return q.hidden_words.length ? `Lacunas: ${q.hidden_words.join(", ")}` : q.expected_answer;
  return q.expected_answer;
}
