"use client";

import { useState } from "react";
import { turmasApi } from "../../../_lib/api";
import { useQuery } from "../../../_lib/useQuery";
import { notify } from "@/app/_lib/notify";
import LoadError from "../../_components/LoadError";

interface TurmaSubject {
  subject_id: string; name: string; icon: string | null; color: string | null; active: boolean;
  teacher_id: string | null; teacher_name: string | null;
  /** Aulas desta disciplina no cronograma da turma. */
  slots: number;
  /** O que já foi lançado ("3 nota(s)"); com lançamentos, a disciplina não pode sair. */
  usage: string[];
}
interface Data {
  subjects: TurmaSubject[];
  teachers: { id: string; name: string }[];
  available: { id: string; name: string; icon: string | null }[];
}

const FIELD = { background: "rgba(255,255,255,0.07)", border: "1px solid rgba(255,255,255,0.1)" };
const OPTION = { background: "#0a1638" };

/** Disciplinas de uma turma e o professor de cada uma. Cada mudança é salva na hora. */
export default function DisciplinasModal({ turma, onClose, onChanged }: {
  turma: { id: string; full_name: string }; onClose: () => void; onChanged: () => void;
}) {
  const { data, loading, error, refetch } = useQuery<Data>(
    () => turmasApi.getDisciplinas(turma.id) as Promise<Data>, [turma.id]
  );
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState("");

  async function run(action: () => Promise<unknown>, fallback: string) {
    setBusy(true);
    try {
      await action();
      onChanged();
    } catch (err) {
      notify(err instanceof Error ? err.message : fallback);
    } finally {
      await refetch();
      setBusy(false);
    }
  }

  function changeTeacher(s: TurmaSubject, teacherId: string) {
    if (s.teacher_id) {
      const next = data?.teachers.find((t) => t.id === teacherId)?.name;
      const msg = next
        ? `Trocar o professor de ${s.name}?\n\nSai: ${s.teacher_name}\nEntra: ${next}`
        : `Deixar ${s.name} sem professor?\n\nSai: ${s.teacher_name}`;
      if (!confirm(`${msg}\n\nNotas, chamadas e diário já lançados ficam guardados. ${next ? `As expedições, as trilhas e os materiais da disciplina nesta turma passam para ${next}.` : "Enquanto não houver professor, só a direção altera as expedições, trilhas e materiais da turma."}`)) return;
    }
    run(() => turmasApi.setDisciplinaProfessor(turma.id, s.subject_id, teacherId || null), "Erro ao definir o professor.");
  }

  function removeSubject(s: TurmaSubject) {
    if (s.usage.length) {
      notify(`Não dá para tirar ${s.name} da turma: ela já tem ${s.usage.join(", ")}.`);
      return;
    }
    const slots = s.slots ? `\n\n${s.slots === 1 ? "A aula dela sai" : `As ${s.slots} aulas dela saem`} do cronograma.` : "";
    if (!confirm(`Tirar ${s.name} da turma ${turma.full_name}?${slots}`)) return;
    run(() => turmasApi.removeDisciplina(turma.id, s.subject_id), "Erro ao tirar a disciplina.");
  }

  function addSubject() {
    if (!adding) return;
    const id = adding;
    setAdding("");
    run(() => turmasApi.addSubjects(turma.id, [id]), "Erro ao acrescentar a disciplina.");
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 modal-backdrop"
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div role="dialog" aria-label="Disciplinas e professores" className="w-full max-w-xl rounded-3xl p-6 space-y-4 overflow-y-auto"
        style={{ background: "#0d1a3a", border: "1px solid rgba(240,192,64,0.2)", maxHeight: "92vh" }}>
        <div className="flex items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-white" style={{ fontFamily: "'Space Grotesk',sans-serif" }}>📚 Disciplinas e professores</h2>
            <p className="text-xs mt-0.5" style={{ color: "rgba(255,255,255,0.45)" }}>{turma.full_name} · cada mudança é salva na hora</p>
          </div>
          <button onClick={onClose} aria-label="Fechar" className="w-8 h-8 rounded-xl flex items-center justify-center shrink-0"
            style={{ background: "rgba(255,255,255,0.08)", color: "rgba(255,255,255,0.5)" }}>✕</button>
        </div>

        {error ? (
          <LoadError compact what="as disciplinas" error={error} onRetry={refetch} />
        ) : !data ? (
          <p className="text-sm text-center py-8" style={{ color: "rgba(255,255,255,0.4)" }}>{loading ? "Carregando…" : ""}</p>
        ) : (
          <>
            {data.subjects.length === 0 && (
              <p className="text-sm text-center py-6" style={{ color: "rgba(255,255,255,0.4)" }}>Esta turma ainda não tem disciplinas.</p>
            )}
            <div className="space-y-2">
              {data.subjects.map((s) => {
                // Professor atual desativado não está na lista de escolha, mas precisa aparecer
                const missing = s.teacher_id && !data.teachers.some((t) => t.id === s.teacher_id);
                return (
                  <div key={s.subject_id} className="flex flex-wrap items-center gap-2 px-3 py-2.5 rounded-2xl"
                    style={{ background: "rgba(255,255,255,0.03)", border: "1px solid rgba(255,255,255,0.07)" }}>
                    <p className="text-sm font-semibold text-white flex-1 min-w-36">
                      {s.icon} {s.name}
                      {!s.active && <span className="text-xs font-normal" style={{ color: "#fbbf24" }}> (desativada)</span>}
                    </p>
                    <select aria-label={`Professor de ${s.name}`} value={s.teacher_id ?? ""} disabled={busy}
                      onChange={(e) => changeTeacher(s, e.target.value)}
                      className="flex-1 min-w-44 px-3 py-2 rounded-xl text-xs outline-none disabled:opacity-50"
                      style={{ ...FIELD, color: s.teacher_id ? "#fff" : "#fbbf24" }}>
                      <option value="" style={OPTION}>Sem professor</option>
                      {missing && <option value={s.teacher_id!} style={OPTION}>{s.teacher_name} (desativado)</option>}
                      {data.teachers.map((t) => <option key={t.id} value={t.id} style={OPTION}>{t.name}</option>)}
                    </select>
                    <button onClick={() => removeSubject(s)} disabled={busy} aria-label={`Tirar ${s.name} da turma`}
                      title={s.usage.length ? `Já tem ${s.usage.join(", ")}` : "Tirar da turma"}
                      className="w-8 h-8 rounded-xl flex items-center justify-center text-sm shrink-0"
                      style={{ background: "rgba(248,113,113,0.1)", border: "1px solid rgba(248,113,113,0.2)", opacity: s.usage.length || busy ? 0.4 : 1 }}>🗑️</button>
                  </div>
                );
              })}
            </div>

            {data.available.length > 0 && (
              <div className="flex gap-2">
                <select aria-label="Disciplina para acrescentar" value={adding} onChange={(e) => setAdding(e.target.value)} disabled={busy}
                  className="flex-1 min-w-0 px-3 py-2.5 rounded-xl text-sm text-white outline-none" style={FIELD}>
                  <option value="" style={OPTION}>Acrescentar disciplina…</option>
                  {data.available.map((s) => <option key={s.id} value={s.id} style={OPTION}>{s.icon} {s.name}</option>)}
                </select>
                <button onClick={addSubject} disabled={!adding || busy}
                  className="px-4 py-2.5 rounded-xl font-bold text-sm disabled:opacity-50"
                  style={{ background: "linear-gradient(135deg,#f0c040,#eab308)", color: "#0a1638" }}>Acrescentar</button>
              </div>
            )}
          </>
        )}

        <button onClick={onClose} className="w-full py-3 rounded-2xl font-semibold text-sm"
          style={{ background: "rgba(255,255,255,0.06)", color: "rgba(255,255,255,0.6)" }}>Fechar</button>
      </div>
    </div>
  );
}
