"use client";

import { useEffect, useRef, useState } from "react";
import { bancoQuestoesApi, construtorProvasApi } from "../../../_lib/api";
import { notify } from "../../../_lib/notify";
import type { ExamQuestion, ImportResult } from "../../../_lib/construtorProvas";
import { QuestionMeta, QuestionSummary, answerOf } from "./QuestionPreview";

const MAX_FILES = 10;
const MAX_SIDE = 2200; // px: foto de celular fica legível e leve
type Dest = "exam" | "bank" | "both";
type Picked = { file: File; key: string };

/** Foto → JPEG menor (o servidor aceita até 5 MB por foto). PDF passa como está. */
async function shrink(file: File): Promise<{ blob: Blob; name: string }> {
  if (file.type === "application/pdf" || /\.pdf$/i.test(file.name)) return { blob: file, name: file.name };
  let bmp: ImageBitmap;
  try { bmp = await createImageBitmap(file); } catch { throw new Error(`Não consegui abrir "${file.name}". Envie foto em JPG ou PNG, ou o PDF.`); }
  const scale = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bmp.width * scale); canvas.height = Math.round(bmp.height * scale);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("O navegador não conseguiu preparar a foto.");
  ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  bmp.close();
  const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, "image/jpeg", 0.85));
  if (!blob) throw new Error("O navegador não conseguiu preparar a foto.");
  return { blob, name: file.name.replace(/\.[^.]+$/, "") + ".jpg" };
}

const fmtSize = (n: number) => (n > 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

/**
 * Importar prova de PDF ou foto: a IA lê as questões impressas; o professor
 * confere, escolhe as que quer e manda para a prova, para o banco ou para os dois.
 * Figuras não vêm junto (a questão chega marcada para o professor resolver).
 */
export default function ImportModal({
  examId, subjectId, gradeId, subjectName, gradeName, room, canInsert, onInsert, onClose,
}: {
  examId: string;
  subjectId: string;
  gradeId: string;
  subjectName: string;
  gradeName: string;
  room: number;
  /** A prova aceita questões agora (não está enviada nem aprovada). */
  canInsert: boolean;
  onInsert: (qs: ExamQuestion[]) => void;
  onClose: () => void;
}) {
  const [files, setFiles] = useState<Picked[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<ImportResult | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [dest, setDest] = useState<Dest>(canInsert ? "exam" : "bank");
  const [saving, setSaving] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  const busy = loading || !!saving;
  const close = () => {
    if (busy) return;
    if (result && !window.confirm("Fechar sem usar as questões lidas?")) return;
    onClose();
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") close(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  function addFiles(list: FileList | null) {
    if (!list?.length) return;
    setErr(null);
    const incoming = Array.from(list);
    const all = [...files, ...incoming.map((file, i) => ({ file, key: `${Date.now()}-${i}-${file.name}` }))];
    const pdfs = all.filter((f) => /pdf$/i.test(f.file.type) || /\.pdf$/i.test(f.file.name));
    if (pdfs.length && all.length > 1) { setErr("Envie um PDF sozinho, ou só fotos."); return; }
    if (all.length > MAX_FILES) { setErr(`No máximo ${MAX_FILES} fotos por vez.`); return; }
    setFiles(all);
  }

  async function ler() {
    if (!files.length) { setErr("Escolha as fotos ou o PDF da prova."); return; }
    setLoading(true); setErr(null);
    try {
      const prepared = await Promise.all(files.map((f) => shrink(f.file)));
      const r = await construtorProvasApi.importFiles(examId, prepared.map((p) => p.blob), prepared.map((p) => p.name));
      if (!alive.current) return;
      setResult(r);
      setPicked(new Set(r.questions.map((q) => q.id)));
    } catch (e) {
      let msg = e instanceof Error ? e.message : "Não foi possível ler a prova.";
      // Respostas do proxy (sem JSON) chegam como "HTTP 504" etc.
      if (/^HTTP 50[24]$/.test(msg)) msg = "A leitura demorou demais e foi interrompida. Envie menos páginas por vez e tente de novo.";
      else if (msg === "HTTP 413") msg = "Os arquivos são grandes demais para o servidor. Envie menos páginas por vez.";
      if (alive.current && msg !== "DEMO_READONLY") setErr(msg);
    } finally {
      if (alive.current) setLoading(false);
    }
  }

  async function concluir() {
    if (!result) return;
    const qs = result.questions.filter((q) => picked.has(q.id));
    if (!qs.length) { setErr("Selecione ao menos uma questão."); return; }
    const toExam = dest !== "bank", toBank = dest !== "exam";
    if (toExam && qs.length > room) { setErr(`A prova aceita mais ${room} questão(ões). Desmarque algumas ou salve só no banco.`); return; }
    setErr(null);
    if (toBank) {
      const savedIds = new Set<string>();
      const failed: number[] = [];
      for (const [i, q] of qs.entries()) {
        setSaving(`Salvando no banco… ${i + 1} de ${qs.length}`);
        try {
          await bancoQuestoesApi.save({ subject_id: subjectId, grade_level_id: gradeId, question: q, source_exam_id: examId });
          savedIds.add(q.id);
        } catch (e) {
          if (e instanceof Error && e.message === "DEMO_READONLY") { setSaving(null); return; }
          failed.push(result.questions.indexOf(q) + 1);
        }
      }
      if (!alive.current) return;
      setSaving(null);
      const saved = savedIds.size;
      if (saved) notify(`${saved} quest${saved === 1 ? "ão salva" : "ões salvas"} no banco da escola.`, "success");
      if (failed.length) {
        notify(`Não foi possível salvar no banco: questão(ões) ${failed.join(", ")} da lista.`, "error");
        if (!toExam) {
          // Deixa o modal aberto só com as que faltaram: tentar de novo não repete as já salvas.
          setResult({ ...result, questions: result.questions.filter((q) => !savedIds.has(q.id)) });
          setPicked((p) => new Set([...p].filter((id) => !savedIds.has(id))));
          setErr(`${failed.length} questão(ões) não foram salvas e continuam na lista. Tente de novo.`);
          return;
        }
      }
    }
    if (toExam) onInsert(qs);
    onClose();
  }

  const flags = result?.flags ?? {};
  const withFigure = result ? result.questions.filter((q) => flags[q.id]?.figure).length : 0;
  const aiAnswers = result ? result.questions.filter((q) => flags[q.id]?.ai_answer).length : 0;

  return (
    <div className="pei-ovl" onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div className="pei-mdl prv-wide" role="dialog" aria-modal="true" aria-labelledby="prv-imp-t" aria-busy={busy}>
        <div className="pei-mh">
          <div>
            <p className="kk">📷 Importar prova</p>
            <h2 id="prv-imp-t">{result ? "Confira as questões lidas" : "Importar de PDF ou foto"}</h2>
            <p>{subjectName} · {gradeName}</p>
          </div>
          <button type="button" className="x" onClick={close} aria-label="Fechar" disabled={busy}>×</button>
        </div>

        {loading ? (
          <div className="pei-mb">
            <div className="prv-loading" role="status">
              <div className="spin" aria-hidden />
              <p>Lendo a prova… pode levar até 2 minutos.</p>
            </div>
          </div>
        ) : result ? (
          <>
            <div className="pei-mb">
              {(result.warnings.length > 0 || withFigure > 0 || aiAnswers > 0) && (
                <div className="prv-warns">
                  <b>Revise antes de usar:</b>
                  <ul>
                    {withFigure > 0 && <li>{withFigure} questão(ões) tinham figura, que não vem junto. Troque a figura por texto, ou desmarque a questão.</li>}
                    {aiAnswers > 0 && <li>O gabarito de {aiAnswers} questão(ões) não estava no documento: a IA resolveu. Confira.</li>}
                    {result.warnings.map((w, i) => <li key={i}>{w}</li>)}
                  </ul>
                </div>
              )}
              <div className="prv-list">
                {result.questions.map((q, i) => {
                  const f = flags[q.id];
                  return (
                    <label key={q.id} className="prv-pick">
                      <input type="checkbox" checked={picked.has(q.id)} aria-label={`Selecionar questão ${i + 1}`}
                        onChange={() => setPicked((s) => { const n = new Set(s); if (n.has(q.id)) n.delete(q.id); else n.add(q.id); return n; })} />
                      <div className="prv-qb">
                        <div className="prv-impmeta">
                          {f?.number && <span className="prv-chip">Questão {f.number} do documento</span>}
                          {f?.ai_answer
                            ? <span className="prv-chip warn">Gabarito sugerido pela IA</span>
                            : <span className="prv-chip ok">Gabarito do documento</span>}
                        </div>
                        <QuestionMeta q={q} warnings={false} />
                        {f?.figure && <p className="prv-fig">🖼️ Tinha figura (não vem junto): {f.figure}</p>}
                        {q.support_text && <p className="prv-qx" style={{ marginTop: 0 }}>{q.support_text}</p>}
                        <p className="prv-qp">{q.prompt}</p>
                        <QuestionSummary q={q} />
                        {answerOf(q) && <p className="prv-ans">Gabarito: {answerOf(q)}</p>}
                        {q.justification && <p className="prv-qx">💬 {q.justification}</p>}
                      </div>
                    </label>
                  );
                })}
              </div>
              <fieldset className="prv-dest">
                <legend className="pei-fl">Para onde vão as selecionadas?</legend>
                <div className="prv-opts">
                  <label title={canInsert ? undefined : "A prova está enviada ou aprovada: não recebe questões agora."}>
                    <input type="radio" name="prv-dest" checked={dest === "exam"} disabled={!canInsert} onChange={() => setDest("exam")} />Inserir na prova
                  </label>
                  <label><input type="radio" name="prv-dest" checked={dest === "bank"} onChange={() => setDest("bank")} />Salvar no banco da escola</label>
                  <label title={canInsert ? undefined : "A prova está enviada ou aprovada: não recebe questões agora."}>
                    <input type="radio" name="prv-dest" checked={dest === "both"} disabled={!canInsert} onChange={() => setDest("both")} />Os dois
                  </label>
                </div>
              </fieldset>
              {saving && <p className="pei-hint2" role="status">{saving}</p>}
              {err && <p className="pei-err" role="alert">{err}</p>}
            </div>
            <div className="pei-mf">
              <button type="button" className="pei-btn" disabled={busy} onClick={() => { setResult(null); setErr(null); }}>← Trocar arquivos</button>
              <div className="prv-mfoot">
                <button type="button" className="pei-btn pei-btn-primary" onClick={() => void concluir()} disabled={!picked.size || busy}>
                  {dest === "bank" ? "Salvar no banco" : dest === "both" ? "Inserir e salvar" : "Inserir na prova"} ({picked.size})
                </button>
              </div>
            </div>
          </>
        ) : (
          <>
            <div className="pei-mb">
              <p className="pei-hint2" style={{ marginTop: 0 }}>
                Envie as fotos das páginas (até {MAX_FILES}, na ordem) ou o PDF da prova (até 20 páginas). A IA lê as questões impressas e monta o gabarito;
                você confere tudo antes de usar. Figuras, gráficos e mapas não vêm junto.
              </p>
              <div className="prv-msg" style={{ marginBottom: 12 }}>
                🔒 Use a prova <b>em branco</b>, sem nome nem respostas de aluno. Os arquivos não ficam guardados: servem só para a leitura.
              </div>
              <input ref={inputRef} type="file" accept="image/jpeg,image/png,image/webp,application/pdf,.pdf" multiple hidden
                onChange={(e) => { addFiles(e.target.files); e.target.value = ""; }} />
              <button type="button" className="pei-addbtn" onClick={() => inputRef.current?.click()} disabled={files.length >= MAX_FILES}>
                + Escolher fotos ou PDF
              </button>
              {files.length > 0 && (
                <ol className="prv-files" aria-label="Arquivos escolhidos">
                  {files.map((f, i) => (
                    <li key={f.key}>
                      <span className="n">{i + 1}</span>
                      <span className="nm">{f.file.name}</span>
                      <span className="prv-sub" style={{ display: "inline" }}>{fmtSize(f.file.size)}</span>
                      <button type="button" className="pei-rm" aria-label={`Tirar ${f.file.name}`} onClick={() => setFiles((l) => l.filter((x) => x.key !== f.key))}>×</button>
                    </li>
                  ))}
                </ol>
              )}
              {err && <p className="pei-err" role="alert">{err}</p>}
            </div>
            <div className="pei-mf">
              <span className="note prv-imp-note">Foto nítida, reta e com boa luz lê melhor.</span>
              <div className="prv-mfoot">
                <button type="button" className="pei-btn" onClick={close}>Cancelar</button>
                <button type="button" className="pei-btn pei-btn-primary" onClick={() => void ler()} disabled={!files.length}>📷 Ler a prova</button>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
