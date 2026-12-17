"use client";

import { LIMITS, type ExamHeader, type ExamOptions } from "../../../_lib/construtorProvas";
import { useStoredUser } from "../../../_lib/useStoredUser";

/**
 * Campos do cabeçalho da prova (título, componente, ano, turma, data e, no
 * editor, as instruções). Escolher a turma acerta o ano; trocar o ano tira a
 * turma que não é dele.
 */
export default function HeaderFields({
  value, options, onChange, withInstructions = false, idPrefix, currentGradeName,
}: {
  value: ExamHeader;
  options: ExamOptions;
  onChange: (patch: Partial<ExamHeader>) => void;
  withInstructions?: boolean;
  idPrefix: string;
  /** Nome do ano já salvo na prova (pode não estar mais na lista). */
  currentGradeName?: string;
}) {
  const { user } = useStoredUser();
  const classes = value.grade_level_id
    ? options.classes.filter((c) => c.grade_level_id === value.grade_level_id)
    : options.classes;
  // Prova antiga pode apontar para componente/turma que saiu da lista: mantém visível.
  const subjectMissing = value.subject_id && !options.subjects.some((s) => s.id === value.subject_id);
  const classMissing = value.class_id && !options.classes.some((c) => c.id === value.class_id);
  const gradeMissing = value.grade_level_id && !options.grades.some((g) => g.id === value.grade_level_id);
  const noClasses = !!value.grade_level_id && classes.length === 0 && !classMissing;
  const id = (k: string) => `${idPrefix}-${k}`;

  return (
    <>
      <div className="pei-fgrp">
        <label className="pei-fl" htmlFor={id("title")}>Título <span className="req">*</span></label>
        <input id={id("title")} type="text" value={value.title} maxLength={LIMITS.title}
          onChange={(e) => onChange({ title: e.target.value })} placeholder="Ex.: Avaliação de Ciências — 2º bimestre" />
      </div>
      <div className="pei-c2">
        <div className="pei-fgrp">
          <label className="pei-fl" htmlFor={id("subject")}>Componente curricular <span className="req">*</span></label>
          <select id={id("subject")} value={value.subject_id} onChange={(e) => onChange({ subject_id: e.target.value })}>
            <option value="">Escolha…</option>
            {subjectMissing && <option value={value.subject_id}>(componente atual)</option>}
            {options.subjects.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </div>
        <div className="pei-fgrp">
          <label className="pei-fl" htmlFor={id("grade")}>Ano ou série <span className="req">*</span></label>
          <select id={id("grade")} value={value.grade_level_id} onChange={(e) => {
            const g = e.target.value;
            const keep = value.class_id && options.classes.find((c) => c.id === value.class_id)?.grade_level_id === g;
            onChange({ grade_level_id: g, class_id: keep ? value.class_id : null });
          }}>
            <option value="">Escolha…</option>
            {gradeMissing && <option value={value.grade_level_id}>{currentGradeName ?? "(ano atual)"}</option>}
            {options.grades.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
          </select>
        </div>
        <div className="pei-fgrp">
          <label className="pei-fl" htmlFor={id("class")}>Turma <span style={{ fontWeight: 400 }}>(opcional)</span></label>
          <select id={id("class")} value={value.class_id ?? ""} onChange={(e) => {
            const c = options.classes.find((x) => x.id === e.target.value);
            onChange(c ? { class_id: c.id, grade_level_id: c.grade_level_id } : { class_id: null });
          }}>
            <option value="">Sem turma (vale para o ano todo)</option>
            {classMissing && <option value={value.class_id!}>(turma atual)</option>}
            {classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
          {noClasses && (
            <p className="pei-hint2" role="status">
              {user?.role === "professor" ? "Nenhuma turma sua neste ano." : "Nenhuma turma da unidade neste ano."}
            </p>
          )}
        </div>
        <div className="pei-fgrp">
          <label className="pei-fl" htmlFor={id("date")}>Data <span style={{ fontWeight: 400 }}>(opcional)</span></label>
          <input id={id("date")} type="date" value={value.exam_date ?? ""} onChange={(e) => onChange({ exam_date: e.target.value || null })} />
        </div>
      </div>
      {withInstructions && (
        <div className="pei-fgrp" style={{ marginBottom: 0 }}>
          <label className="pei-fl" htmlFor={id("instr")}>Instruções gerais <span style={{ fontWeight: 400 }}>(opcional)</span></label>
          <textarea id={id("instr")} value={value.instructions} maxLength={LIMITS.instructions}
            onChange={(e) => onChange({ instructions: e.target.value })}
            placeholder="Ex.: Leia cada questão com atenção. Use caneta azul ou preta." />
        </div>
      )}
    </>
  );
}

export function headerError(h: ExamHeader): string | null {
  if (!h.title.trim()) return "Informe o título da prova.";
  if (!h.subject_id) return "Escolha o componente curricular.";
  if (!h.grade_level_id) return "Escolha o ano ou série.";
  return null;
}
