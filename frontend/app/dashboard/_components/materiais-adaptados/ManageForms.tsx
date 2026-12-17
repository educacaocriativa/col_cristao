"use client";

// Formulários do "Gerenciar materiais" (só super admin). Cada um chama a própria
// rota e mostra o erro da API como veio.
import { useEffect, useRef, useState, type FormEvent } from "react";
import { materiaisAdaptadosApi } from "../../../_lib/api";
import {
  COVER_TYPES, GRADES, MAX_COVER_MB, MAX_PDF_MB, PROFILE_GROUPS, PROFILE_OPTIONS, coverProblem, pdfProblem, profileLabel,
  type AdaptedCollection, type AdaptedInactive, type AdaptedItem, type AdaptedSchool, type ProfileOption,
} from "../../../_lib/materiaisAdaptados";

const message = (e: unknown, fallback: string) =>
  e instanceof Error ? (e.message === "DEMO_READONLY" ? "Modo demonstração: só leitura." : e.message) : fallback;

/** Desativar e excluir pedem confirmação em dois cliques. */
export function ConfirmButton({ label, confirmLabel, target, disabled, onConfirm }: {
  label: string; confirmLabel: string; target: string; disabled: boolean; onConfirm: () => void;
}) {
  const [asking, setAsking] = useState(false);
  if (!asking) return <button type="button" className="pei-btn pei-btn-danger" disabled={disabled} aria-label={`${label}: ${target}`} onClick={() => setAsking(true)}>{label}</button>;
  return <>
    <button type="button" className="pei-btn" disabled={disabled} onClick={() => setAsking(false)}>Cancelar</button>
    <button type="button" className="pei-btn pei-btn-danger" disabled={disabled} aria-label={`${confirmLabel}: ${target}`} onClick={() => { setAsking(false); onConfirm(); }}>{confirmLabel}</button>
  </>;
}

export function ActiveToggle({ active, what = "", target, disabled, onChange }: {
  active: boolean; what?: string; target: string; disabled: boolean; onChange: (active: boolean) => void;
}) {
  const label = (verb: string) => `${verb} ${what}`.trim();
  if (!active) return <button type="button" className="pei-btn" disabled={disabled} aria-label={`Reativar: ${target}`} onClick={() => onChange(true)}>{label("Reativar")}</button>;
  return <ConfirmButton label={label("Desativar")} confirmLabel="Confirmar desativação" target={target} disabled={disabled} onConfirm={() => onChange(false)} />;
}

// ── Capa ─────────────────────────────────────────────────────
/** A foto exige login, então vem pela API (com o token) e vira uma URL local. Sem foto: ícone. */
export function CollectionCover({ id, cover, preview }: { id: string; cover: string | null; preview?: boolean }) {
  const [loaded, setLoaded] = useState<{ cover: string; url: string } | null>(null);
  useEffect(() => {
    if (!cover) return;
    let gone = false, url = "";
    materiaisAdaptadosApi.cover(id, cover)
      .then((blob) => { if (gone) return; url = URL.createObjectURL(blob); setLoaded({ cover, url }); })
      .catch(() => { /* fica o ícone */ });
    return () => { gone = true; if (url) URL.revokeObjectURL(url); };
  }, [id, cover]);
  if (!cover || loaded?.cover !== cover) return <span className="mat-ic" aria-hidden>📚</span>;
  // eslint-disable-next-line @next/next/no-img-element
  return <span className={preview ? "mat-cover preview" : "mat-cover"}><img src={loaded.url} alt="" /></span>;
}

function CoverField({ onFile, disabled }: { onFile: (f: File | null) => void; disabled: boolean }) {
  const [problem, setProblem] = useState("");
  return <div>
    <label className="mat-f">Foto da capa (JPG, PNG ou WebP, até {MAX_COVER_MB} MB)
      <input type="file" accept={COVER_TYPES.join(",")} disabled={disabled} onChange={(e) => {
        const f = e.target.files?.[0] ?? null;
        const found = f ? coverProblem(f) : "";
        if (found) e.target.value = "";
        setProblem(found); onFile(found ? null : f);
      }} /></label>
    {problem && <p className="pei-err" role="alert">{problem}</p>}
  </div>;
}

function FormEnd({ saving, disabled, label, onClose }: { saving: boolean; disabled?: boolean; label: string; onClose: () => void }) {
  return <div className="mat-end">
    <button type="button" className="pei-btn" disabled={saving} onClick={onClose}>Cancelar</button>
    <button type="submit" className="pei-btn pei-btn-primary" disabled={saving || disabled}>{saving ? "Salvando…" : label}</button>
  </div>;
}

// ── Coleção (criar e editar) ─────────────────────────────────
export function CollectionForm({ collection, onClose, onSaved }: {
  /** Ausente = criar. */
  collection?: AdaptedCollection; onClose: () => void; onSaved: (notice: string) => void;
}) {
  const [name, setName] = useState(collection?.name ?? "");
  const [photo, setPhoto] = useState<File | null>(null);
  const [hasCover, setHasCover] = useState(Boolean(collection?.cover));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [createdId, setCreatedId] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (saving || !name.trim()) return;
    setSaving(true); setError("");
    let id = collection?.id ?? createdId;
    try {
      if (!id) { id = (await materiaisAdaptadosApi.createCollection(name.trim())).id; setCreatedId(id); }
      else if (name.trim() !== collection?.name) await materiaisAdaptadosApi.patchCollection(id, { name: name.trim() });
      if (photo) await materiaisAdaptadosApi.putCover(id, photo);
      onSaved(collection ? "Coleção salva." : "Coleção criada. Abra a coleção para enviar as lições e liberar o acesso.");
    } catch (err) {
      const why = message(err, "Não foi possível salvar a coleção.");
      // A coleção já foi criada e só a foto falhou: salvar de novo tenta só a foto.
      setError(id && !collection ? `A coleção foi criada, mas algo falhou: ${why} Tente salvar de novo.` : why);
      setSaving(false);
    }
  }
  async function removeCover() {
    if (!collection) return;
    setSaving(true); setError("");
    try { await materiaisAdaptadosApi.deleteCover(collection.id); setHasCover(false); }
    catch (err) { setError(message(err, "Não foi possível remover a foto.")); }
    setSaving(false);
  }
  return <form className="mat-form" onSubmit={submit}>
    <h2>{collection ? "Editar coleção" : "Criar coleção"}</h2>
    {error && <p className="mat-msg err" role="alert">{error}</p>}
    <label className="mat-f">Nome da coleção *<input type="text" required maxLength={160} value={name} disabled={saving} placeholder="Ex.: Leio, Escrevo e Calculo" onChange={(e) => setName(e.target.value)} /></label>
    <CoverField onFile={setPhoto} disabled={saving} />
    {collection && hasCover && !photo && <div className="mat-coverrow">
      <CollectionCover id={collection.id} cover={collection.cover} preview />
      <button type="button" className="pei-btn pei-btn-danger" disabled={saving} onClick={removeCover}>Remover foto</button>
    </div>}
    <FormEnd saving={saving} disabled={!name.trim()} label="Salvar coleção" onClose={() => {
      // Fechou depois de criar ou de remover a foto: a lista precisa recarregar.
      if (createdId || (collection?.cover && !hasCover)) onSaved(createdId ? "Coleção criada." : "Foto removida."); else onClose();
    }} />
  </form>;
}

// ── Livro ────────────────────────────────────────────────────
export function BookForm({ book, onClose, onSaved }: { book: AdaptedItem; onClose: () => void; onSaved: () => void }) {
  const [title, setTitle] = useState(book.title);
  const [grade, setGrade] = useState(book.grade);
  const [subject, setSubject] = useState(book.subject);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (saving || !title.trim()) return;
    setSaving(true); setError("");
    try { await materiaisAdaptadosApi.patchBook(book.book_id, { title: title.trim(), grade, subject: subject.trim() }); onSaved(); }
    catch (err) { setError(message(err, "Não foi possível salvar o livro.")); setSaving(false); }
  }
  return <form className="mat-form" onSubmit={submit}>
    <h2>Editar livro</h2>
    <p className="note">O nome, a série e o componente valem para todas as lições e PDFs do livro.</p>
    {error && <p className="mat-msg err" role="alert">{error}</p>}
    <div className="mat-fields">
      <label className="mat-f">Nome do livro *<input type="text" required maxLength={200} value={title} disabled={saving} onChange={(e) => setTitle(e.target.value)} /></label>
      <label className="mat-f">Série / ano *<select value={grade} disabled={saving} onChange={(e) => setGrade(e.target.value)}>{GRADES.map((g) => <option key={g}>{g}</option>)}</select></label>
      <label className="mat-f">Componente curricular<input type="text" maxLength={120} value={subject} disabled={saving} onChange={(e) => setSubject(e.target.value)} /></label>
    </div>
    <FormEnd saving={saving} disabled={!title.trim()} label="Salvar livro" onClose={onClose} />
  </form>;
}

// ── Edições na linha: nome da lição e tipo do PDF ────────────
export function LessonForm({ id, name: initial, onClose, onSaved }: { id: string; name: string; onClose: () => void; onSaved: () => void }) {
  const [name, setName] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (saving || !name.trim()) return;
    setSaving(true); setError("");
    try { await materiaisAdaptadosApi.patchLesson(id, { name: name.trim() }); onSaved(); }
    catch (err) { setError(message(err, "Não foi possível salvar a lição.")); setSaving(false); }
  }
  return <form className="mat-inline" onSubmit={submit}>
    <label className="mat-f">Nome da lição<input type="text" required maxLength={200} value={name} disabled={saving} onChange={(e) => setName(e.target.value)} /></label>
    <span className="mat-acts"><button type="button" className="pei-btn" disabled={saving} onClick={onClose}>Cancelar</button>
      <button type="submit" className="pei-btn pei-btn-primary" disabled={saving || !name.trim()}>Salvar</button></span>
    {error && <p className="pei-err" role="alert">{error}</p>}
  </form>;
}

export function ProfileForm({ id, profile: initial, options, onClose, onSaved }: {
  id: string; profile: string; options: ProfileOption[]; onClose: () => void; onSaved: () => void;
}) {
  const [profile, setProfile] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (saving) return;
    if (profile === initial) { onClose(); return; }
    setSaving(true); setError("");
    try { await materiaisAdaptadosApi.patchProfile(id, profile); onSaved(); }
    catch (err) { setError(message(err, "Não foi possível trocar o tipo de adaptação.")); setSaving(false); }
  }
  return <form className="mat-inline" onSubmit={submit}>
    <label className="mat-f">Tipo de adaptação<select value={profile} disabled={saving} onChange={(e) => setProfile(e.target.value)}>{options.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}</select></label>
    <span className="mat-acts"><button type="button" className="pei-btn" disabled={saving} onClick={onClose}>Cancelar</button>
      <button type="submit" className="pei-btn pei-btn-primary" disabled={saving}>Salvar</button></span>
    {error && <p className="pei-err" role="alert">{error}</p>}
  </form>;
}

// ── Enviar lição ─────────────────────────────────────────────
interface Row { key: number; profile: string; file: File | null; error: string }

/**
 * Envia os PDFs de UMA lição; cada arquivo leva o seu tipo de adaptação. Sobem
 * um por vez; o que falhar fica na tela com o motivo, sem reenviar o que subiu.
 */
export function UploadForm({ collection, books, initial, onClose, onSaved, onBusy }: {
  collection: AdaptedCollection; books: string[];
  /** Aberto de dentro de um livro: já vem preenchido. */
  initial?: AdaptedItem;
  onClose: () => void; onSaved: (count: number, inactive: AdaptedInactive, done: boolean) => void; onBusy: (busy: boolean) => void;
}) {
  const [grade, setGrade] = useState(initial?.grade ?? "");
  const [title, setTitle] = useState(initial?.title ?? "");
  const [lesson, setLesson] = useState("");
  const [subject, setSubject] = useState(initial?.subject ?? "");
  const [rows, setRows] = useState<Row[]>([{ key: 0, profile: "", file: null, error: "" }]);
  const nextKey = useRef(1);
  const [progress, setProgress] = useState("");
  const [error, setError] = useState("");
  const saving = progress !== "";
  const patch = (key: number, p: Partial<Row>) => setRows((cur) => cur.map((r) => (r.key === key ? { ...r, ...p } : r)));
  const ready = Boolean(title.trim() && lesson.trim() && grade) && rows.every((r) => r.file && r.profile);

  // Envio em andamento: avisa antes de fechar a aba.
  useEffect(() => {
    if (!saving) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [saving]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (saving || !ready) return;
    setError(""); onBusy(true);
    const sent = new Set<number>(), failed = new Map<number, string>();
    let inactive: AdaptedInactive = null;
    for (const [i, row] of rows.entries()) {
      setProgress(rows.length > 1 ? `Enviando ${i + 1} de ${rows.length} (${profileLabel(row.profile)})…` : "Enviando o PDF…");
      const form = new FormData();
      const fields = { collection_id: collection.id, grade, profile: row.profile, title: title.trim(), lesson: lesson.trim(), subject: subject.trim() };
      for (const [k, v] of Object.entries(fields)) form.append(k, v);
      form.append("file", row.file!);
      try {
        const saved = await materiaisAdaptadosApi.upload(form);
        sent.add(row.key); inactive ??= saved.inactive;
      } catch (err) { failed.set(row.key, message(err, "Não foi possível enviar este PDF.")); }
    }
    setProgress(""); onBusy(false);
    if (sent.size) onSaved(sent.size, inactive, !failed.size);
    if (!failed.size) return;
    setRows((cur) => cur.filter((r) => !sent.has(r.key)).map((r) => ({ ...r, error: failed.get(r.key) ?? "" })));
    setError(sent.size ? `${sent.size} de ${rows.length} PDFs foram enviados. Confira abaixo os que falharam.`
      : rows.length > 1 ? "Nenhum PDF foi enviado. Confira o motivo em cada arquivo." : "");
  }

  return <form className="mat-form" onSubmit={submit}>
    <h2>Enviar lição adaptada</h2>
    <p className="note">Coleção: {collection.name}. Para subir a mesma lição em vários tipos de adaptação, use “Adicionar outro arquivo”.</p>
    {error && <p className="mat-msg err" role="alert">{error}</p>}
    <div className="mat-fields">
      <label className="mat-f">Série / ano *<select required value={grade} disabled={saving} onChange={(e) => setGrade(e.target.value)}><option value="">Selecione a série / ano</option>{GRADES.map((g) => <option key={g}>{g}</option>)}</select></label>
      <label className="mat-f">Componente curricular<input type="text" maxLength={120} value={subject} disabled={saving} placeholder="Ex.: Ciências" onChange={(e) => setSubject(e.target.value)} /></label>
      <label className="mat-f">Nome do livro *<input type="text" required maxLength={200} value={title} disabled={saving} list="mat-books" placeholder="Ex.: Livro 1 — Ciências" onChange={(e) => setTitle(e.target.value)} /></label>
      <label className="mat-f">Nome da lição *<input type="text" required maxLength={200} value={lesson} disabled={saving} placeholder="Ex.: Lição 3 — O ciclo da água" onChange={(e) => setLesson(e.target.value)} /></label>
    </div>
    <datalist id="mat-books">{books.map((b) => <option key={b} value={b} />)}</datalist>
    {rows.map((row, i) => <div key={row.key} className="mat-file">
      <label className="mat-f">Tipo de adaptação *<select required value={row.profile} disabled={saving} onChange={(e) => patch(row.key, { profile: e.target.value, error: "" })}>
        <option value="">Selecione o tipo de adaptação</option>
        {PROFILE_GROUPS.map((g) => <optgroup key={g} label={g}>{PROFILE_OPTIONS.filter((o) => o.group === g).map((o) =>
          <option key={o.id} value={o.id} disabled={rows.some((r) => r.key !== row.key && r.profile === o.id)}>{o.label}</option>)}</optgroup>)}
      </select></label>
      <label className="mat-f">PDF da lição * (até {MAX_PDF_MB} MB)<input type="file" accept="application/pdf" disabled={saving} onChange={(e) => {
        const f = e.target.files?.[0] ?? null;
        const problem = f ? pdfProblem(f) : "";
        if (problem) e.target.value = "";
        patch(row.key, { file: problem ? null : f, error: problem });
      }} /></label>
      {rows.length > 1 && <button type="button" className="pei-btn" disabled={saving} aria-label={`Remover o arquivo ${i + 1}`} onClick={() => setRows((cur) => cur.filter((r) => r.key !== row.key))}>🗑</button>}
      {row.error && <p className="pei-err" role="alert">{row.error}</p>}
    </div>)}
    <div><button type="button" className="pei-btn" disabled={saving || rows.length >= PROFILE_OPTIONS.length}
      onClick={() => { const key = nextKey.current++; setRows((cur) => [...cur, { key, profile: "", file: null, error: "" }]); }}>+ Adicionar outro arquivo</button></div>
    {saving && <p role="status" className="mat-msg">{progress} Arquivos grandes podem levar alguns minutos; não feche a página.</p>}
    <div className="mat-end">
      <button type="button" className="pei-btn" disabled={saving} onClick={onClose}>Cancelar</button>
      <button type="submit" className="pei-btn pei-btn-primary" disabled={saving || !ready}>{saving ? "Enviando…" : rows.length > 1 ? `Enviar ${rows.length} PDFs` : "Enviar lição"}</button>
    </div>
  </form>;
}

// ── Acessos ──────────────────────────────────────────────────
export function AccessModal({ collection, onClose, onSaved }: { collection: AdaptedCollection; onClose: () => void; onSaved: () => void }) {
  const [schools, setSchools] = useState<AdaptedSchool[] | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    let gone = false;
    materiaisAdaptadosApi.access(collection.id)
      .then((r) => { if (!gone) setSchools(r); })
      .catch((e) => { if (!gone) setError(message(e, "Não foi possível carregar as unidades.")); });
    return () => { gone = true; };
  }, [collection.id]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && !saving) onClose(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [saving, onClose]);
  const all = Boolean(schools?.length) && schools!.every((s) => s.granted);
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!schools || saving) return;
    setSaving(true); setError("");
    try { await materiaisAdaptadosApi.saveAccess(collection.id, schools.filter((s) => s.granted).map((s) => s.id)); onSaved(); }
    catch (err) { setError(message(err, "Não foi possível salvar os acessos.")); setSaving(false); }
  }
  return <div className="pei-ovl mat-ovl" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget && !saving) onClose(); }}>
    <form className="pei-mdl" role="dialog" aria-modal="true" aria-labelledby="mat-access-title" onSubmit={submit}>
      <div className="pei-mh">
        <div><span className="kk">Acessos</span><h2 id="mat-access-title">Quem pode acessar “{collection.name}”</h2>
          <p>Professores, coordenação e direção das unidades marcadas veem e baixam os PDFs desta coleção.</p></div>
        <button type="button" className="x" autoFocus disabled={saving} onClick={onClose} aria-label="Fechar">×</button>
      </div>
      <div className="pei-mb">
        {error && <p className="pei-err" role="alert">{error}</p>}
        {!schools ? !error && <p role="status">Carregando…</p> : !schools.length ? <p>Nenhuma unidade cadastrada.</p> : <>
          <div><button type="button" className="pei-btn" disabled={saving} onClick={() => setSchools(schools.map((s) => ({ ...s, granted: !all })))}>{all ? "Desmarcar todas" : "Marcar todas"}</button></div>
          <div className="mat-schools">{schools.map((s) => <label key={s.id}>
            <input type="checkbox" checked={s.granted} disabled={saving} onChange={(e) => setSchools(schools.map((x) => (x.id === s.id ? { ...x, granted: e.target.checked } : x)))} />
            <span>{s.name}<small>{s.city}/{s.state}{s.active ? "" : " · unidade desativada"}</small></span>
          </label>)}</div>
        </>}
      </div>
      <div className="pei-mf"><button type="button" className="pei-btn" disabled={saving} onClick={onClose}>Cancelar</button>
        <button type="submit" className="pei-btn pei-btn-primary" disabled={saving || !schools}>{saving ? "Salvando…" : "Salvar acessos"}</button></div>
    </form>
  </div>;
}
