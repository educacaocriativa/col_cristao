"use client";

import "../pei/pei.css";
import "./provas.css";
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { construtorProvasApi } from "../../../_lib/api";
import { notify } from "../../../_lib/notify";
import { useStoredUser } from "../../../_lib/useStoredUser";
import {
  STATUS_LABEL, fmtDate, fmtValue, openExamPrint, type ExamHeader, type ExamListRow, type ExamOptions, type ExamStatus,
} from "../../../_lib/construtorProvas";
import HeaderFields, { headerError } from "./HeaderFields";

const EMPTY: ExamHeader = { title: "", subject_id: "", grade_level_id: "", class_id: null, exam_date: null, instructions: "" };

/** Lista de provas. basePath = rota da área, ex.: /dashboard/piloto/construtor-provas */
export default function ExamList({ basePath }: { basePath: string }) {
  const router = useRouter();
  const { user } = useStoredUser();
  const [rows, setRows] = useState<ExamListRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [busca, setBusca] = useState("");
  const [creating, setCreating] = useState<false | "blank" | "import">(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [statusF, setStatusF] = useState<ExamStatus | "">("");
  const [cfg, setCfg] = useState<{ approval_required: boolean; can_edit: boolean } | null>(null);
  const [cfgBusy, setCfgBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    construtorProvasApi.config().then((c) => { if (alive) setCfg(c); }).catch(() => { if (alive) setCfg(null); });
    return () => { alive = false; };
  }, []);

  async function toggleApproval(on: boolean) {
    setCfgBusy(true);
    setCfg((c) => (c ? { ...c, approval_required: on } : c)); // muda na hora; volta se der erro
    try {
      const r = await construtorProvasApi.setConfig(on);
      setCfg((c) => (c ? { ...c, approval_required: r.approval_required } : c));
      notify(on ? "Aprovação ligada: a partir de agora, só prova aprovada pela coordenação pode ser impressa." : "Aprovação desligada: as provas voltam a ser impressas sem aprovação.", "success");
    } catch (e) {
      setCfg((c) => (c ? { ...c, approval_required: !on } : c));
      if (!(e instanceof Error && e.message === "DEMO_READONLY")) notify(e instanceof Error ? e.message : "Não foi possível mudar a configuração.", "error");
    } finally { setCfgBusy(false); }
  }

  useEffect(() => {
    let alive = true;
    construtorProvasApi.list()
      .then((d) => { if (alive) { setRows(Array.isArray(d) ? d : []); setError(null); } })
      .catch((e) => { if (alive) setError(e instanceof Error ? e.message : "Não foi possível carregar as provas."); });
    return () => { alive = false; };
  }, [reload]);

  const q = busca.trim().toLowerCase();
  const filtered = useMemo(() => (rows ?? []).filter((r) => (!statusF || (!r.is_adapted && r.status === statusF)) && (!q
    || [r.title, r.subject_name, r.grade_name, r.class_name ?? "", r.creator_name ?? ""].some((v) => v.toLowerCase().includes(q)))), [rows, q, statusF]);
  const counts = useMemo(() => {
    const c: Record<ExamStatus, number> = { draft: 0, pending: 0, approved: 0, returned: 0 };
    for (const r of rows ?? []) if (!r.is_adapted) c[r.status ?? "draft"] += 1;
    return c;
  }, [rows]);
  const showFlow = !!cfg?.approval_required || counts.pending + counts.approved + counts.returned > 0;
  const multiSchool = useMemo(() => new Set((rows ?? []).map((r) => r.school_name)).size > 1, [rows]);
  const showAuthor = user?.role !== "professor";
  const isSuper = user?.role === "super_admin";

  async function duplicar(r: ExamListRow) {
    setBusy(r.id);
    try {
      const { id } = await construtorProvasApi.duplicate(r.id);
      notify("Prova duplicada. Abrindo a cópia…", "success");
      router.push(`${basePath}/${id}`);
    } catch (e) {
      if (!(e instanceof Error && e.message === "DEMO_READONLY")) notify(e instanceof Error ? e.message : "Não foi possível duplicar.", "error");
    } finally { setBusy(null); }
  }

  async function excluir(r: ExamListRow) {
    if (!window.confirm(`Excluir a prova "${r.title}"? Esta ação não pode ser desfeita.`)) return;
    setBusy(r.id);
    try {
      await construtorProvasApi.remove(r.id);
      notify("Prova excluída.", "success");
      setReload((n) => n + 1);
    } catch (e) {
      if (!(e instanceof Error && e.message === "DEMO_READONLY")) notify(e instanceof Error ? e.message : "Não foi possível excluir.", "error");
    } finally { setBusy(null); }
  }

  return (
    <div className="pei-root">
      <div className="prv-head">
        <div>
          <h1>Construtor de provas</h1>
          <p>
            Monte a prova questão por questão (múltipla escolha, V ou F, resposta curta, discursiva, completar e
            múltiplas perguntas), gere questões com IA ou use o banco da escola, e imprima a folha do aluno e o gabarito.
          </p>
        </div>
        <div className="prv-acts">
          <Link href={`${basePath}/banco`} className="pei-btn">📚 Banco de questões</Link>
          <button type="button" className="pei-btn" onClick={() => setCreating("import")} disabled={isSuper}
            title={isSuper ? "Para criar uma prova, entre como alguém da unidade." : "Crie a prova a partir das fotos ou do PDF de uma prova impressa"}>
            📷 Importar prova
          </button>
          <button type="button" className="pei-btn pei-btn-primary" onClick={() => setCreating("blank")} disabled={isSuper}
            title={isSuper ? "Para criar uma prova, entre como alguém da unidade." : undefined}>
            + Nova prova
          </button>
        </div>
      </div>
      {isSuper && <div className="prv-msg">Você vê as provas de todas as unidades. Para criar uma, use &quot;Entrar como&quot; em Unidades.</div>}
      {cfg?.can_edit && (
        <div className="prv-cfg">
          <label>
            <input type="checkbox" checked={cfg.approval_required} disabled={cfgBusy} onChange={(e) => void toggleApproval(e.target.checked)} />
            <span>
              <b>Aprovação da coordenação antes de imprimir</b>
              <span className="prv-sub">
                {cfg.approval_required
                  ? "Ligada: o professor envia a prova, a coordenação (ou a direção) aprova ou devolve, e só a prova aprovada pode ser impressa."
                  : "Desligada: as provas são impressas sem aprovação. Só a direção muda esta opção."}
              </span>
            </span>
          </label>
        </div>
      )}

      <div className="pei-bar">
        <input type="text" className="pei-input pei-search" value={busca} onChange={(e) => setBusca(e.target.value)}
          placeholder="Buscar por título, componente, turma ou autor…" aria-label="Buscar prova" />
      </div>
      {showFlow && (
        <div className="prv-sfilter" role="group" aria-label="Filtrar por situação">
          {([["", "Todas"], ["pending", `Aguardando aprovação (${counts.pending})`], ["returned", `Devolvidas (${counts.returned})`], ["approved", `Aprovadas (${counts.approved})`], ["draft", `Rascunhos (${counts.draft})`]] as const).map(([v, label]) => (
            <button key={v} type="button" className={`prv-chip prv-chip-btn${statusF === v ? " on" : ""}${v === "pending" && counts.pending ? " warn" : ""}`} aria-pressed={statusF === v} onClick={() => setStatusF(v)}>{label}</button>
          ))}
        </div>
      )}

      {!rows && !error ? (
        <><div className="pei-skel" /><div className="pei-skel" /></>
      ) : error ? (
        <div className="pei-state">
          <div className="ic">⚠️</div>
          <h2>Não foi possível carregar</h2>
          <p>{error}</p>
          <button type="button" className="pei-btn pei-btn-primary" onClick={() => { setError(null); setReload((n) => n + 1); }}>Tentar de novo</button>
        </div>
      ) : rows!.length === 0 ? (
        <div className="pei-state">
          <div className="ic">📝</div>
          <h2>Nenhuma prova ainda</h2>
          <p>Crie a primeira prova: escolha o componente e o ano, depois vá adicionando as questões.</p>
          {!isSuper && (
            <div className="prv-acts" style={{ justifyContent: "center" }}>
              <button type="button" className="pei-btn" onClick={() => setCreating("import")}>📷 Importar prova</button>
              <button type="button" className="pei-btn pei-btn-primary" onClick={() => setCreating("blank")}>+ Nova prova</button>
            </div>
          )}
        </div>
      ) : (
        <div className="pei-tbl">
          <div className="scroll">
            <table>
              <thead>
                <tr>
                  <th>Prova</th>
                  <th className="pei-hide-sm">Turma / ano</th>
                  <th className="pei-hide-sm">Data</th>
                  <th>Questões</th>
                  {showAuthor && <th className="pei-hide-sm">Autor</th>}
                  {multiSchool && <th className="pei-hide-sm">Unidade</th>}
                  <th>Ações</th>
                </tr>
              </thead>
              <tbody>
                {filtered.length === 0 ? (
                  <tr><td colSpan={7} className="pei-empty">{q ? <>Nenhuma prova encontrada para &quot;{busca}&quot;.</> : "Nenhuma prova nesta situação."}</td></tr>
                ) : filtered.map((r) => (
                  <tr key={r.id}>
                    <td>
                      <Link href={`${basePath}/${r.id}`} className="prv-title">{r.title}</Link>
                      <span className="prv-sub">{r.subject_name}</span>
                      {(r.is_adapted || r.adapted_count > 0 || (!r.is_adapted && (r.status !== "draft" || showFlow))) && (
                        <span style={{ display: "flex", flexWrap: "wrap", gap: 4, marginTop: 4 }}>
                          {!r.is_adapted && showFlow && (
                            <span className={`prv-chip${r.status === "approved" ? " ok" : r.status === "pending" ? " warn" : r.status === "returned" ? " bad" : ""}`}>
                              {STATUS_LABEL[r.status ?? "draft"]}
                            </span>
                          )}
                          {r.is_adapted && <span className="prv-chip">🧩 Adaptada{r.student_name ? ` · ${r.student_name}` : ""}</span>}
                          {r.is_adapted && !r.review_ok && <span className="prv-chip warn">revisão pendente</span>}
                          {r.adapted_count > 0 && <span className="prv-chip">{r.adapted_count} {r.adapted_count === 1 ? "versão adaptada" : "versões adaptadas"}</span>}
                        </span>
                      )}
                    </td>
                    <td className="pei-hide-sm">{r.class_name ?? r.grade_name}</td>
                    <td className="pei-hide-sm prv-num">{fmtDate(r.exam_date) || "—"}</td>
                    <td className="prv-num">
                      {r.question_count}
                      {r.total_value > 0 && <span className="prv-sub">valor {fmtValue(r.total_value)}</span>}
                    </td>
                    {showAuthor && <td className="pei-hide-sm">{r.creator_name ?? "—"}</td>}
                    {multiSchool && <td className="pei-hide-sm">{r.school_name}</td>}
                    <td>
                      <div className="pei-acts">
                        <button type="button" className="txt" onClick={() => router.push(`${basePath}/${r.id}`)}>Abrir</button>
                        <button type="button" title="Imprimir folha do aluno" aria-label={`Imprimir folha do aluno: ${r.title}`} onClick={() => openExamPrint(r.id, false)}>🖨️</button>
                        <button type="button" title="Imprimir gabarito" aria-label={`Imprimir gabarito: ${r.title}`} onClick={() => openExamPrint(r.id, true)}>🔑</button>
                        {!isSuper && !r.is_adapted && <button type="button" title="Duplicar" aria-label={`Duplicar: ${r.title}`} disabled={busy === r.id} onClick={() => duplicar(r)}>⧉</button>}
                        {r.can_delete && <button type="button" title="Excluir" aria-label={`Excluir: ${r.title}`} disabled={busy === r.id} onClick={() => excluir(r)}>🗑️</button>}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="pei-tfoot"><span>{filtered.length} prova{filtered.length === 1 ? "" : "s"}</span></div>
        </div>
      )}

      {creating && <NewExamModal importing={creating === "import"} onClose={() => setCreating(false)}
        onCreated={(id) => router.push(`${basePath}/${id}${creating === "import" ? "?importar=1" : ""}`)} />}
    </div>
  );
}

function NewExamModal({ onClose, onCreated, importing }: { onClose: () => void; onCreated: (id: string) => void; importing?: boolean }) {
  const [options, setOptions] = useState<ExamOptions | null>(null);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [form, setForm] = useState<ExamHeader>(EMPTY);
  const [err, setErr] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let alive = true;
    construtorProvasApi.options()
      .then((o) => { if (alive) setOptions(o); })
      .catch((e) => { if (alive) setLoadErr(e instanceof Error ? e.message : "Não foi possível carregar as opções."); });
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && !saving) onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, saving]);

  async function criar(e: React.FormEvent) {
    e.preventDefault();
    const problem = headerError(form);
    if (problem) { setErr(problem); return; }
    setSaving(true); setErr(null);
    try {
      const { id } = await construtorProvasApi.create({ ...form, title: form.title.trim() });
      onCreated(id);
    } catch (e2) {
      const msg = e2 instanceof Error ? e2.message : "Não foi possível criar a prova.";
      if (msg !== "DEMO_READONLY") setErr(msg);
      setSaving(false);
    }
  }

  return (
    <div className="pei-ovl" onMouseDown={(e) => { if (e.target === e.currentTarget && !saving) onClose(); }}>
      <form className="pei-mdl" role="dialog" aria-modal="true" aria-labelledby="prv-new-t" onSubmit={criar}>
        <div className="pei-mh">
          <div>
            <p className="kk">Construtor de provas</p>
            <h2 id="prv-new-t">{importing ? "Importar prova" : "Nova prova"}</h2>
            <p>{importing ? "Preencha o cabeçalho; em seguida você envia as fotos ou o PDF da prova." : "Depois de criar, você adiciona as questões."}</p>
          </div>
          <button type="button" className="x" onClick={onClose} aria-label="Fechar">×</button>
        </div>
        <div className="pei-mb">
          {loadErr ? <p className="pei-err">{loadErr}</p> : !options ? <div className="pei-skel" /> : (
            <>
              {options.subjects.length === 0 && <p className="pei-err">Esta unidade ainda não tem componentes curriculares cadastrados.</p>}
              <HeaderFields idPrefix="prv-new" value={form} options={options} onChange={(p) => { setErr(null); setForm((f) => ({ ...f, ...p })); }} />
            </>
          )}
          {err && <p className="pei-err" role="alert">{err}</p>}
        </div>
        <div className="pei-mf">
          <span className="note">* obrigatório</span>
          <div style={{ display: "flex", gap: 8 }}>
            <button type="button" className="pei-btn" onClick={onClose} disabled={saving}>Cancelar</button>
            <button type="submit" className="pei-btn pei-btn-primary" disabled={saving || !options}>{saving ? "Criando…" : importing ? "Criar e importar" : "Criar e abrir"}</button>
          </div>
        </div>
      </form>
    </div>
  );
}
