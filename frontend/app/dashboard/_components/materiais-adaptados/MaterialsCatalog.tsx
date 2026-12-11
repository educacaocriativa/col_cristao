"use client";

import "../pei/pei.css";
import "./materiais.css";
import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { materiaisAdaptadosApi } from "../../../_lib/api";
import {
  PROFILE_OPTIONS, byGrade, byName, formatSize, pdfProblem, plain, plural, profileLabel,
  type AdaptedCatalog, type AdaptedItem,
} from "../../../_lib/materiaisAdaptados";
import { AccessModal, ActiveToggle, BookForm, CollectionCover, CollectionForm, ConfirmButton, LessonForm, ProfileForm, UploadForm } from "./ManageForms";

interface Props {
  /** Rota da área, ex.: /dashboard/piloto/materiais-adaptados */
  basePath: string;
  /** Tela "Gerenciar materiais" do super admin; sem isso é só ver e baixar. */
  manage?: boolean;
}
type Panel = "create" | "collection" | "book" | "upload" | "access" | null;
const INACTIVE_TEXT = { colecao: "a coleção está desativada", livro: "o livro está desativado", licao: "a lição está desativada" } as const;

export default function MaterialsCatalog(props: Props) {
  return <Suspense fallback={<div className="pei-root"><div className="pei-skel" /></div>}><FromUrl {...props} /></Suspense>;
}

/** Três passos na URL: coleções → livros (?colecao=) → lições (&livro=). Trocar de passo recomeça a tela. */
function FromUrl(props: Props) {
  const search = useSearchParams();
  const collection = search.get("colecao") ?? "";
  const book = collection ? search.get("livro") ?? "" : "";
  return <Catalog key={`${collection}|${book}`} {...props} collection={collection} book={book} />;
}

function Catalog({ basePath, manage = false, collection, book }: Props & { collection: string; book: string }) {
  const [data, setData] = useState<AdaptedCatalog | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [panel, setPanel] = useState<Panel>(null);
  const [busy, setBusy] = useState<string | null>(null);
  /** Envio em andamento: a tela não deixa sair do formulário no meio. */
  const [sending, setSending] = useState(false);
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    let gone = false;
    materiaisAdaptadosApi.list(collection, manage)
      .then((r) => { if (!gone) { setData(r); setError(""); } })
      .catch((e) => { if (!gone) setError(e instanceof Error ? e.message : "Não foi possível carregar os materiais."); });
    return () => { gone = true; };
  }, [collection, manage, revision]);

  const reload = () => setRevision((v) => v + 1);
  const closePanel = useCallback(() => setPanel(null), []);
  const saved = (text: string) => { setPanel(null); setError(""); setNotice(text); reload(); };
  const toggle = (p: Panel) => { setPanel((cur) => (cur === p ? null : p)); setNotice(""); };

  /** Ação de um botão: marca ocupado, mostra o erro da API e recarrega a lista. */
  async function act(key: string, run: () => Promise<unknown>, done?: string) {
    if (busy) return;
    setBusy(key); setError(""); setNotice("");
    try { await run(); if (done) { setNotice(done); reload(); } }
    catch (e) { const m = e instanceof Error ? e.message : ""; if (m !== "DEMO_READONLY") setError(m || "Não foi possível concluir a ação."); }
    finally { setBusy(null); }
  }
  const download = (item: AdaptedItem) => act(item.id, () => materiaisAdaptadosApi.download(item.id, item.filename));

  const current = data?.collections.find((c) => c.id === collection);
  const items = (data?.items ?? []).filter((i) => i.collection_id === collection);
  const bookItems = book ? items.filter((i) => i.book_id === book) : [];
  const first = bookItems[0];
  const collectionUrl = `${basePath}?colecao=${collection}`;
  const locked = busy !== null || sending;

  const title = first?.title ?? current?.name ?? (manage ? "Gerenciar materiais" : "Materiais Adaptados");
  const subtitle = first ? `${[first.grade, first.subject].filter(Boolean).join(" · ")}. Baixe cada lição no tipo de adaptação que for usar.`
    : current ? "Livros adaptados em PDF, lição por lição. Escolha o livro para ver as lições."
      : manage ? "Crie as coleções, envie as lições adaptadas e libere o acesso por unidade."
        : "Escolha uma coleção para ver os livros adaptados disponíveis para baixar.";

  return (
    <div className="pei-root mat-root">
      <header className="mat-head">
        <div><h1>{title} {manage && (first ? !first.book_active : current && !current.active) && <span className="mat-off">Desativad{first ? "o" : "a"}</span>}</h1><p>{subtitle}</p></div>
        {manage && data && <div className="mat-acts">
          {!collection && <button type="button" className="pei-btn pei-btn-primary" onClick={() => toggle("create")}>+ Criar coleção</button>}
          {current && <>
            <button type="button" className="pei-btn" disabled={sending} onClick={() => setPanel("access")}>👥 Acessos</button>
            <button type="button" className="pei-btn pei-btn-primary" disabled={sending} onClick={() => toggle("upload")}>⬆ Enviar lição</button>
          </>}
          {current && !book && <>
            <button type="button" className="pei-btn" disabled={sending} onClick={() => toggle("collection")}>✏️ Editar coleção</button>
            <ActiveToggle active={current.active} what="coleção" target={current.name} disabled={locked}
              onChange={(active) => act("colecao", () => materiaisAdaptadosApi.patchCollection(current.id, { active }), active ? "Coleção reativada." : "Coleção desativada.")} />
          </>}
          {first && <>
            <button type="button" className="pei-btn" disabled={sending} onClick={() => toggle("book")}>✏️ Editar livro</button>
            <ActiveToggle active={first.book_active} what="livro" target={first.title} disabled={locked}
              onChange={(active) => act("livro", () => materiaisAdaptadosApi.patchBook(first.book_id, { active }), active ? "Livro reativado." : "Livro desativado.")} />
          </>}
        </div>}
      </header>

      {collection && <nav className="mat-crumb" aria-label="Etapas da biblioteca">
        {sending ? <span>Envio em andamento…</span> : <>
          <Link href={basePath}>Coleções</Link><span aria-hidden>/</span>
          {book ? <><Link href={collectionUrl}>{current?.name ?? "Coleção"}</Link><span aria-hidden>/</span><span aria-current="page">{first?.title ?? "Livro"}</span></>
            : <span aria-current="page">{current?.name ?? "Coleção"}</span>}
        </>}
      </nav>}

      {error && <div className="mat-msg err" role="alert">{error}{!data && <button type="button" className="pei-btn" onClick={reload}>Tentar novamente</button>}</div>}
      {notice && <p className="mat-msg" role="status">{notice}</p>}
      {manage && current && !current.active && <p className="mat-msg off">Coleção desativada: não aparece para as unidades. Reative para liberar de novo.</p>}
      {manage && first && !first.book_active && <p className="mat-msg off">Livro desativado: não aparece para as unidades. Reative para liberar de novo.</p>}

      {manage && panel === "create" && <CollectionForm onClose={closePanel} onSaved={saved} />}
      {manage && panel === "collection" && current && <CollectionForm collection={current} onClose={closePanel} onSaved={saved} />}
      {manage && panel === "book" && first && <BookForm book={first} onClose={closePanel} onSaved={() => saved("Livro salvo.")} />}
      {manage && panel === "upload" && current && <UploadForm collection={current} initial={first}
        books={[...new Set(items.map((i) => i.title))].sort(byName)} onClose={closePanel} onBusy={setSending}
        onSaved={(count, inactive, done) => {
          if (done) setPanel(null);
          setError("");
          setNotice(inactive ? `Enviado, mas ${INACTIVE_TEXT[inactive]}: só aparece para as unidades depois de reativar.`
            : done ? `${plural(count, "PDF enviado", "PDFs enviados")}. Já aparece para as unidades marcadas em “Acessos”.` : "");
          reload();
        }} />}
      {manage && panel === "access" && current && <AccessModal collection={current} onClose={closePanel} onSaved={() => saved("Acessos salvos.")} />}

      {!data ? !error && <><div className="pei-skel" /><div className="pei-skel" /></>
        : !collection ? <Collections basePath={basePath} data={data} manage={manage} />
          : !current ? <Empty icon="🔎" title="Coleção não encontrada" text="Ela pode ter sido desativada ou não estar liberada para a sua unidade." />
            : !book ? <Books base={collectionUrl} items={items} manage={manage} locked={sending} />
              : !first ? <Empty icon="📖" title="Livro sem lições" text="Este livro não tem lições disponíveis." />
                : <Lessons items={bookItems} manage={manage} busy={busy} locked={locked} onDownload={download} onSaved={saved} act={act} onError={(m) => { setNotice(""); setError(m); }} />}
    </div>
  );
}

function Empty({ icon, title, text }: { icon: string; title: string; text: string }) {
  return <div className="pei-state"><div className="ic" aria-hidden>{icon}</div><h2>{title}</h2><p>{text}</p></div>;
}

// ── Passo 1: coleções ────────────────────────────────────────
function Collections({ basePath, data, manage }: { basePath: string; data: AdaptedCatalog; manage: boolean }) {
  if (!data.collections.length) return <Empty icon="📚" title="Nenhuma coleção disponível"
    text={manage ? "Crie a primeira coleção com “Criar coleção”." : "Nenhuma coleção foi liberada para a sua unidade ainda. Peça a liberação à administração da rede."} />;
  return <div className="mat-grid">{data.collections.map((c) => <Link key={c.id} href={`${basePath}?colecao=${c.id}`} className="mat-card">
    <CollectionCover id={c.id} cover={c.cover} />
    <strong>{c.name}</strong>
    {manage && !c.active && <span className="mat-off">Desativada</span>}
    <span className="sub">{plural(c.count, "PDF adaptado", "PDFs adaptados")}</span>
    <span className="cta">Ver os livros →</span>
  </Link>)}</div>;
}

// ── Passo 2: livros ──────────────────────────────────────────
function Books({ base, items, manage, locked }: { base: string; items: AdaptedItem[]; manage: boolean; locked: boolean }) {
  const [search, setSearch] = useState("");
  const [grade, setGrade] = useState("");
  const groups = new Map<string, AdaptedItem[]>();
  for (const i of items) groups.set(i.book_id, [...(groups.get(i.book_id) ?? []), i]);
  const books = [...groups.values()].sort(([a], [b]) => byGrade(a.grade, b.grade) || byName(a.title, b.title));
  if (!books.length) return <Empty icon="📖" title="Esta coleção ainda não tem livros" text={manage ? "Use “Enviar lição” para subir o primeiro PDF." : "Nenhum livro foi publicado nesta coleção ainda."} />;
  const term = plain(search.trim());
  const visible = books.filter(([b]) => (!grade || b.grade === grade) && plain(`${b.title} ${b.grade} ${b.subject}`).includes(term));
  return <>
    <div className="mat-bar">
      <input type="text" aria-label="Buscar livro" placeholder="Buscar por livro, série ou componente…" value={search} onChange={(e) => setSearch(e.target.value)} />
      <select aria-label="Série / ano" value={grade} onChange={(e) => setGrade(e.target.value)}><option value="">Todas as séries</option>{[...new Set(books.map(([b]) => b.grade))].map((g) => <option key={g}>{g}</option>)}</select>
    </div>
    {!visible.length ? <Empty icon="🔎" title="Nenhum livro encontrado" text="Ajuste a busca ou a série." /> : <div className="mat-grid">{visible.map((list) => {
      const b = list[0];
      return <Link key={b.book_id} href={`${base}&livro=${b.book_id}`} className="mat-card" onClick={(e) => { if (locked) e.preventDefault(); }}>
        <span className="mat-ic" aria-hidden>📖</span>
        <span className="sub">{[b.grade, b.subject].filter(Boolean).join(" · ")}</span>
        <strong>{b.title}</strong>
        {manage && !b.book_active && <span className="mat-off">Desativado</span>}
        <span className="sub">{plural(new Set(list.map((i) => i.lesson_id)).size, "lição", "lições")} · {plural(new Set(list.map((i) => i.profile)).size, "tipo de adaptação", "tipos de adaptação")}</span>
        <span className="cta">Ver as lições →</span>
      </Link>;
    })}</div>}
    <p className="mat-foot">{visible.length} de {plural(books.length, "livro", "livros")}</p>
  </>;
}

// ── Passo 3: lições ──────────────────────────────────────────
function Lessons({ items, manage, busy, locked, onDownload, onSaved, act, onError }: {
  items: AdaptedItem[]; manage: boolean; busy: string | null; locked: boolean;
  onDownload: (item: AdaptedItem) => void; onSaved: (notice: string) => void;
  act: (key: string, run: () => Promise<unknown>, done?: string) => Promise<void>; onError: (message: string) => void;
}) {
  const [search, setSearch] = useState("");
  const [profile, setProfile] = useState("");
  /** Edição na linha: id da lição (nome) ou do PDF (tipo). */
  const [editing, setEditing] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const fileTarget = useRef<AdaptedItem | null>(null);

  const available = PROFILE_OPTIONS.filter((o) => items.some((i) => i.profile === o.id));
  // O tipo filtrado deixou de existir (excluído ou trocado): volta a mostrar todos.
  const filter = available.some((o) => o.id === profile) ? profile : "";
  const term = plain(search.trim());
  const visible = items.filter((i) => (!filter || i.profile === filter) && plain(i.lesson).includes(term))
    .sort((a, b) => byName(a.lesson, b.lesson) || byName(profileLabel(a.profile), profileLabel(b.profile)));
  const lessonIds = [...new Set(visible.map((i) => i.lesson_id))];
  const done = (text: string) => { setEditing(null); onSaved(text); };

  return <>
    <div className="mat-bar">
      <input type="text" aria-label="Buscar lição" placeholder="Buscar lição pelo nome…" value={search} onChange={(e) => setSearch(e.target.value)} />
      <select aria-label="Tipo de adaptação" value={filter} onChange={(e) => setProfile(e.target.value)}><option value="">Todos os tipos de adaptação</option>{available.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}</select>
    </div>
    {manage && <input ref={fileInput} type="file" accept="application/pdf" hidden aria-label="Novo arquivo PDF" onChange={(e) => {
      const file = e.target.files?.[0], target = fileTarget.current;
      e.target.value = "";
      if (!file || !target) return;
      const problem = pdfProblem(file);
      if (problem) { onError(problem); return; }
      void act(`${target.id}:arquivo`, () => materiaisAdaptadosApi.replaceFile(target.id, file), "Arquivo trocado.");
    }} />}

    {!lessonIds.length && <Empty icon="🔎" title="Nenhuma lição encontrada" text="Ajuste a busca ou o tipo de adaptação." />}
    <div className="mat-lessons">{lessonIds.map((id) => {
      const all = items.filter((i) => i.lesson_id === id);
      const { lesson, lesson_active: active } = all[0];
      return <section key={id} className={active ? "mat-lesson" : "mat-lesson off"} aria-label={lesson}>
        <div className="mat-lh">
          {editing === id ? <LessonForm id={id} name={lesson} onClose={() => setEditing(null)} onSaved={() => done("Lição salva.")} /> : <>
            <h2>{lesson}</h2>
            {!active && <span className="mat-off">Desativada</span>}
            {manage && <span className="mat-acts">
              <button type="button" className="pei-btn" disabled={locked} aria-label={`Editar lição: ${lesson}`} onClick={() => setEditing(id)}>Editar</button>
              <ActiveToggle active={active} target={lesson} disabled={locked}
                onChange={(on) => void act(`licao:${id}`, () => materiaisAdaptadosApi.patchLesson(id, { active: on }), on ? "Lição reativada." : "Lição desativada: não aparece para as unidades.")} />
            </span>}
          </>}
        </div>
        {visible.filter((i) => i.lesson_id === id).map((item) => {
          const label = profileLabel(item.profile), target = `${lesson}, ${label}`;
          if (editing === item.id) {
            // Só os tipos que a lição ainda não tem, mais o atual.
            const taken = new Set(all.filter((o) => o.id !== item.id).map((o) => o.profile));
            return <div key={item.id} className="mat-pdf"><ProfileForm id={item.id} profile={item.profile} options={PROFILE_OPTIONS.filter((o) => !taken.has(o.id))}
              onClose={() => setEditing(null)} onSaved={() => done("Tipo de adaptação trocado.")} /></div>;
          }
          return <div key={item.id} className="mat-pdf">
            <span className="type">{label}</span>
            <span className="file">📄 {item.filename} · {formatSize(item.size_bytes)}</span>
            <span className="mat-acts">
              {manage && <>
                <button type="button" className="pei-btn" disabled={locked} aria-label={`Trocar tipo: ${target}`} onClick={() => setEditing(item.id)}>Trocar tipo</button>
                <button type="button" className="pei-btn" disabled={locked} aria-label={`Trocar arquivo: ${target}`} onClick={() => { fileTarget.current = item; fileInput.current?.click(); }}>{busy === `${item.id}:arquivo` ? "Enviando…" : "Trocar arquivo"}</button>
                <ConfirmButton label="Excluir" confirmLabel="Confirmar exclusão" target={target} disabled={locked}
                  onConfirm={() => void act(item.id, () => materiaisAdaptadosApi.remove(item.id), "PDF excluído.")} />
              </>}
              <button type="button" className="pei-btn pei-btn-primary" disabled={locked} aria-label={`Baixar PDF: ${target}`} onClick={() => onDownload(item)}>{busy === item.id ? "Aguarde…" : "⬇ Baixar PDF"}</button>
            </span>
          </div>;
        })}
      </section>;
    })}</div>
    <p className="mat-foot">{lessonIds.length} de {plural(new Set(items.map((i) => i.lesson_id)).size, "lição", "lições")} · {plural(visible.length, "PDF", "PDFs")}</p>
  </>;
}
