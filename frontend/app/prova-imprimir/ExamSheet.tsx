"use client";

import {
  completeParts, fmtDate, fmtValue, letter, totalValue,
  type ExamDetail, type ExamQuestion,
} from "../_lib/construtorProvas";

// Folha da prova para imprimir (usada pela impressão avulsa e pelo pacote da turma).
// gab → versão do professor: respostas em magenta + gabarito comentado.
// Versão adaptada (PEI): aplica o plano de diagramação (fonte, espaçamento,
// fundo, roteiro, pausas, partes, questões por página). A folha do aluno não diz
// que é adaptada; o título sai o da prova original.

/** Título para o aluno: o da prova original (sem "versão adaptada"). */
export const sheetTitle = (e: ExamDetail) =>
  e.is_adapted ? (e.base_title ?? e.title.replace(/ — versão adaptada \d+$/, "")) : e.title;

export function ExamSheet({ exam, gab, studentName }: { exam: ExamDetail; gab: boolean; studentName?: string }) {
  const total = totalValue(exam.questions);
  const plan = exam.is_adapted ? exam.adaptation?.plan ?? null : null;
  const roteiro = exam.is_adapted ? exam.adaptation?.report.roteiro ?? [] : [];
  const n = exam.questions.length;
  const half = plan?.duas_partes && n > 1 ? Math.ceil(n / 2) : 0;
  const style = plan ? ({ "--fs": String(plan.font_scale), "--lh": String(plan.line_scale) } as React.CSSProperties) : undefined;
  const aluno = studentName ?? (exam.is_adapted ? exam.student_name ?? "" : "");

  return (
    <section className={`prv-doc${plan?.sand ? " sand" : ""}`} style={style}>
      {gab && <p className="gabtag">GABARITO — versão do professor</p>}
      {gab && plan && (
        <div className="profbox">
          <p><b>Versão adaptada — perfil {exam.adaptation?.perfil_label}</b>{exam.student_name ? ` · ${exam.student_name}` : ""}{plan.conditions.length ? ` · ${plan.conditions.join(", ")}` : ""}</p>
          {plan.flags.length > 0 && (
            <>
              <p className="k2">Orientações de aplicação</p>
              <ul>{plan.flags.map((f) => <li key={f}>{f}</li>)}</ul>
            </>
          )}
        </div>
      )}

      <table className="head">
        <colgroup><col style={{ width: "30mm" }} /><col /><col style={{ width: "13%" }} /><col style={{ width: "34%" }} /></colgroup>
        <tbody>
          <tr>
            <td rowSpan={4} className="logo">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/logo_cristao.png" alt="Colégio Cristão" />
            </td>
            <td colSpan={3}><span className="k">Escola</span> Colégio Cristão — {exam.school_name}</td>
          </tr>
          <tr>
            <td colSpan={2}><span className="k">Componente</span> {exam.subject_name}</td>
            <td><span className="k">Turma</span> {exam.class_name ?? exam.grade_name}</td>
          </tr>
          <tr>
            <td colSpan={2}><span className="k">Professor(a)</span> {exam.creator_name ?? ""}</td>
            <td><span className="k">Data</span> {fmtDate(exam.exam_date) || "____/____/______"}</td>
          </tr>
          <tr>
            <td><span className="k">Aluno(a)</span> {aluno}</td>
            <td><span className="k">Nº</span></td>
            <td><span className="k">Valor</span> {total > 0 ? fmtValue(total) : ""} &nbsp; <span className="k">Nota</span></td>
          </tr>
        </tbody>
      </table>

      <h1>{sheetTitle(exam)}</h1>
      {exam.instructions.trim() && (
        <div className="instr"><b>Instruções:</b> <span className="pre">{exam.instructions}</span></div>
      )}

      {roteiro.length > 0 && (
        <div className="roteiro">
          <p><b>O que você vai fazer nesta prova</b></p>
          <ol>{roteiro.map((r, i) => <li key={i}><span className="rn">{i + 1}</span> {r}</li>)}</ol>
        </div>
      )}

      {exam.questions.length === 0 && <p className="msg">Esta prova ainda não tem questões.</p>}
      <ol className="qs">
        {exam.questions.map((q, i) => {
          const part = half ? (i === 0 ? 1 : i === half ? 2 : 0) : 0;
          const pageBreak = i > 0 && ((plan?.per_page ? i % plan.per_page === 0 : false) || part === 2);
          const pause = !!plan?.pausas && i > 0 && i % 3 === 0 && !pageBreak;
          return (
            <li key={q.id} className="qwrap" style={pageBreak ? { breakBefore: "page" } : undefined}>
              {pause && <p className="pausa">⏸ Pausa rápida: respire fundo, alongue os braços e continue.</p>}
              {part > 0 && <p className="parte">Parte {part}</p>}
              <Question q={q} n={i + 1} gab={gab} />
            </li>
          );
        })}
      </ol>
    </section>
  );
}

function Lines({ n, blank }: { n: number; blank: boolean }) {
  if (n <= 0) return null;
  return <div className={blank ? "blank" : "lines"} style={{ height: `calc(${n} * var(--ln))` }} aria-hidden />;
}

function Question({ q, n, gab }: { q: ExamQuestion; n: number; gab: boolean }) {
  return (
    <div className="q">
      <p className="prompt">
        <b>{n}.</b> <span className="pre">{q.prompt}</span>
        {q.value != null && <span className="val"> ({fmtValue(q.value)})</span>}
      </p>
      {q.support_text.trim() && <div className="support pre">{q.support_text}</div>}
      {q.steps?.length > 0 && (
        <ol className="steps">
          <li className="st">Passo a passo</li>
          {q.steps.map((s, i) => <li key={i}><span className="rn">{i + 1}</span> {s}</li>)}
        </ol>
      )}

      {q.kind === "multiple_choice" && (
        <ol className="alts">
          {q.alternatives.map((a, i) => (
            <li key={i} className={gab && a.correct ? "ans" : undefined}>
              <span className="lt">{letter(i)})</span> {a.text}{gab && a.correct ? "  ✓" : ""}
            </li>
          ))}
        </ol>
      )}

      {q.kind === "true_false" && (
        <ol className="alts">
          {q.true_false_items.map((t, i) => (
            <li key={i}>
              <span className={`tf${gab ? " ans" : ""}`}>( {gab ? t.value : "  "} )</span> {t.text}
            </li>
          ))}
        </ol>
      )}

      {q.kind === "multiple_questions" && (
        <ol className="subs">
          {q.sub_questions.map((s, i) => (
            <li key={i}>
              <p><span className="lt">{letter(i)})</span> {s.text}</p>
              {gab && s.answer ? <p className="ans pre">{s.answer}</p> : <Lines n={2} blank={false} />}
            </li>
          ))}
        </ol>
      )}

      {q.kind === "complete" && (
        <p className="complete pre">
          {completeParts(q.complete_text, q.hidden_words).map((p, i) =>
            p.t === "text" ? <span key={i}>{p.v}</span>
              : gab && p.answer ? <span key={i} className="gap ans">{p.answer}</span>
              : <span key={i} className="gap">{" ".repeat(18)}</span>)}
        </p>
      )}

      {(q.kind === "short_answer" || q.kind === "discursive") && (
        gab && q.expected_answer.trim()
          ? <p className="ans pre">{q.expected_answer}</p>
          : <Lines n={q.response_lines} blank={q.response_lines_blank} />
      )}
      {gab && q.kind === "complete" && q.expected_answer.trim() && <p className="ans pre">{q.expected_answer}</p>}

      {gab && (q.justification.trim() || q.skill_references.length > 0 || q.bloom) && (
        <div className="coment">
          {q.justification.trim() && <p className="pre"><b>Gabarito comentado:</b> {q.justification}</p>}
          {(q.skill_references.length > 0 || q.bloom) && (
            <p className="bncc">{[q.skill_references.length ? `BNCC: ${q.skill_references.join(", ")}` : "", q.bloom ? `Bloom: ${q.bloom}` : ""].filter(Boolean).join(" · ")}</p>
          )}
        </div>
      )}
    </div>
  );
}

/** Fundo cinza na tela, folhas A4; uma folha por página na impressão. */
export function PrintShell({ children }: { children: React.ReactNode }) {
  return (
    <main className="prv-print">
      {children}
      <style>{`
        body { background: #e5e7eb; }
        .prv-print { padding: 24px 0; }
        .prv-print .msg { color: #475569; text-align: center; padding: 40px 0; font-family: Arial, Helvetica, sans-serif; }
        .prv-print .bar { max-width: 210mm; margin: 0 auto 16px; display: flex; flex-wrap: wrap; gap: 8px; justify-content: flex-end; align-items: center; font-family: Arial, Helvetica, sans-serif; }
        .prv-print .bar button, .prv-print .bar a { padding: 8px 14px; border-radius: 8px; border: 1px solid #cbd5e1; background: #fff; cursor: pointer; font-size: 13px; color: #111827; text-decoration: none; }
        .prv-print .bar button.primary { background: #1b3a8f; color: #fff; border-color: #1b3a8f; }
        .prv-print .bar .info { margin-right: auto; font-size: 13px; color: #334155; }
        .prv-print .warn { max-width: 210mm; margin: 0 auto 16px; padding: 10px 14px; border-radius: 8px; background: #fef3c7; border: 1px solid #f59e0b; color: #78350f; font: 13px/1.5 Arial, Helvetica, sans-serif; }
        .prv-print .warn ul { margin: 4px 0 0 18px; }
        .prv-doc + .prv-doc { margin-top: 24px; }
        .prv-doc { --ln: calc(8mm * var(--fs, 1)); max-width: 210mm; margin: 0 auto; padding: 14mm; background: #fff; color: #111827; font-family: Arial, Helvetica, sans-serif; font-size: calc(12.5px * var(--fs, 1)); line-height: var(--lh, 1.45); box-shadow: 0 4px 24px rgba(0,0,0,0.12); }
        .prv-doc.sand { background: #fbf3df; print-color-adjust: exact; -webkit-print-color-adjust: exact; }
        .prv-doc .profbox { border: 1.5px solid #7c3aed; border-radius: 6px; padding: 6px 10px; margin-bottom: 10px; font-size: 12px; color: #4c1d95; }
        .prv-doc .profbox p { margin: 0; }
        .prv-doc .profbox .k2 { font-size: 10px; font-weight: 700; text-transform: uppercase; margin-top: 4px !important; }
        .prv-doc .profbox ul { margin: 2px 0 0 16px; padding: 0; list-style: disc; }
        .prv-doc .roteiro { border: 2px solid #111827; border-radius: 8px; padding: 8px 12px; margin-bottom: 10px; }
        .prv-doc .roteiro p { margin: 0 0 4px; }
        .prv-doc .roteiro li, .prv-doc .steps li { margin: 3px 0; display: flex; gap: 8px; align-items: baseline; }
        .prv-doc .rn { display: inline-flex; align-items: center; justify-content: center; min-width: 1.6em; height: 1.6em; border: 1.5px solid #111827; border-radius: 50%; font-weight: 700; font-size: .85em; flex-shrink: 0; }
        .prv-doc .steps { border: 1px dashed #6b7280; border-radius: 6px; padding: 4px 10px; margin: 4px 0 6px; }
        .prv-doc .steps .st { font-weight: 700; font-size: .85em; text-transform: uppercase; }
        .prv-doc .pausa { margin: 14px 0 0; padding: 6px 10px; border-top: 2px dotted #6b7280; border-bottom: 2px dotted #6b7280; text-align: center; font-weight: 700; }
        .prv-doc .parte { margin: 14px 0 0; font-size: 1.15em; font-weight: 800; text-transform: uppercase; border-bottom: 2px solid #111827; }
        .prv-doc .pre { white-space: pre-wrap; overflow-wrap: anywhere; }
        .prv-doc .gabtag { display: inline-block; margin-bottom: 8px; padding: 3px 10px; border: 1.5px solid #c026d3; color: #c026d3; font-weight: 700; font-size: 11px; letter-spacing: .05em; border-radius: 4px; }
        .prv-doc table.head { width: 100%; border-collapse: collapse; table-layout: fixed; }
        .prv-doc table.head td { border: 1px solid #111827; padding: 5px 8px; vertical-align: top; height: 9mm; overflow-wrap: anywhere; }
        .prv-doc table.head .k { font-size: 9.5px; font-weight: 700; text-transform: uppercase; color: #374151; margin-right: 4px; }
        .prv-doc table.head .logo { width: 30mm; text-align: center; vertical-align: middle; }
        .prv-doc table.head .logo img { max-width: 26mm; max-height: 30mm; object-fit: contain; }
        .prv-doc h1 { font-size: calc(15px * var(--fs, 1)); font-weight: 800; text-align: center; margin: 12px 0 8px; text-transform: uppercase; }
        .prv-doc .instr { border: 1px solid #9ca3af; border-radius: 4px; padding: 6px 10px; margin-bottom: 10px; font-size: calc(12px * var(--fs, 1)); }
        .prv-doc ol { list-style: none; margin: 0; padding: 0; }
        .prv-doc .q { margin-top: 14px; break-inside: avoid; }
        .prv-doc .prompt { margin: 0 0 4px; }
        .prv-doc .val { font-weight: 700; }
        .prv-doc .support { border: 1px solid #cbd5e1; background: #f8fafc; padding: 6px 10px; margin: 4px 0 6px; font-size: calc(12px * var(--fs, 1)); }
        .prv-doc .alts li { margin: 3px 0 3px 14px; }
        .prv-doc .lt { font-weight: 700; margin-right: 2px; }
        .prv-doc .tf { font-family: 'Courier New', monospace; font-weight: 700; margin-right: 4px; }
        .prv-doc .subs li { margin: 4px 0 6px 14px; }
        .prv-doc .subs p { margin: 0; }
        .prv-doc .lines { background-image: repeating-linear-gradient(to bottom, transparent 0, transparent calc(var(--ln) - 1px), #6b7280 calc(var(--ln) - 1px), #6b7280 var(--ln)); margin-top: 2px; print-color-adjust: exact; -webkit-print-color-adjust: exact; }
        .prv-doc .blank { margin-top: 2px; }
        .prv-doc .complete { margin: 4px 0 0; line-height: 2; }
        .prv-doc .gap { display: inline-block; min-width: 28mm; border-bottom: 1px solid #111827; text-align: center; line-height: 1.3; }
        .prv-doc .ans { color: #c026d3; font-weight: 700; print-color-adjust: exact; -webkit-print-color-adjust: exact; }
        .prv-doc p.ans { margin: 4px 0 0 14px; }
        .prv-doc .coment { margin: 6px 0 0 14px; padding: 5px 9px; border-left: 3px solid #c026d3; background: #fdf4ff; color: #701a75; font-size: 11.5px; print-color-adjust: exact; -webkit-print-color-adjust: exact; }
        .prv-doc .coment p { margin: 0; }
        .prv-doc .bncc { font-size: 10.5px; color: #86198f; margin-top: 2px !important; }
        @media print {
          @page { size: A4; margin: 12mm; }
          body { background: #fff !important; }
          .prv-print { padding: 0; }
          .prv-doc { margin: 0; padding: 0; max-width: none; box-shadow: none; }
          .prv-doc + .prv-doc { margin-top: 0; break-before: page; }
          .noprint { display: none !important; }
        }
      `}</style>
    </main>
  );
}
