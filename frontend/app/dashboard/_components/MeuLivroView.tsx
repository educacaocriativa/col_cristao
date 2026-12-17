"use client";

import { useEffect, useMemo, useState } from "react";
import { booksApi } from "../../_lib/api";
import { dedupeSubjects, subjectKey, subjectStyle } from "../_lib/subjectStyle";

interface BookItem {
  id: string;
  name: string;
  file_size: number | null;
  schools: { id: string; name: string }[];
  grade_levels: { id: string; name: string; order_index: number }[];
  created_at: string;
}

interface BookCollection {
  id: string;
  name: string;
  subject: string | null;
  for_aluno: boolean;
  for_professor: boolean;
  items: BookItem[];
  created_at: string;
}

function formatSize(bytes: number | null): string {
  if (!bytes) return "-";
  const mb = bytes / (1024 * 1024);
  if (mb >= 1) return `${mb.toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function gradesLabel(item: BookItem): string {
  return [...item.grade_levels]
    .sort((a, b) => a.order_index - b.order_index)
    .map((g) => g.name)
    .join(", ");
}

const isTeacherBook = (c: BookCollection) => c.for_professor && !c.for_aluno;

export default function MeuLivroView() {
  const [collections, setCollections] = useState<BookCollection[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<string>("all");
  const [selectedCollectionId, setSelectedCollectionId] = useState<string | null>(null);
  const [openItemId, setOpenItemId] = useState<string | null>(null);

  useEffect(() => {
    booksApi
      .myCollections()
      .then((d) =>
        setCollections(
          (d as BookCollection[]).map((c) => ({
            ...c,
            // Partes em ordem natural: "Unidade 2" antes de "Unidade 10"
            items: [...c.items].sort((a, b) =>
              a.name.localeCompare(b.name, "pt-BR", { numeric: true, sensitivity: "base" }),
            ),
          })),
        ),
      )
      .catch((e) => setError(e instanceof Error ? e.message : "Erro ao carregar livros."))
      .finally(() => setLoading(false));
  }, []);

  const selectedCollection = collections.find((c) => c.id === selectedCollectionId) ?? null;
  const openItem = selectedCollection?.items.find((item) => item.id === openItemId) ?? null;

  // Disciplinas presentes (sem repetir variações de escrita)
  const subjects = useMemo(
    () => dedupeSubjects(collections.map((c) => c.subject ?? "").filter(Boolean)),
    [collections],
  );
  const hasNoSubject = collections.some((c) => !c.subject);
  /** Forma padronizada do nome da disciplina ("matemática" -> "Matemática"). */
  const subjectLabel = (raw: string | null) =>
    raw ? subjects.find((s) => subjectKey(s) === subjectKey(raw)) ?? raw : null;
  const visible = collections.filter((c) =>
    filter === "all" ? true
      : filter === "none" ? !c.subject
      : c.subject && subjectKey(c.subject) === filter,
  );

  // Esc fecha a leitura (ou volta da lista de PDFs)
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key !== "Escape") return;
      if (openItemId) {
        setOpenItemId(null);
        // Livro de um PDF só abriu direto: ao fechar, volta para a estante.
        if (selectedCollection && selectedCollection.items.length === 1) setSelectedCollectionId(null);
      } else if (selectedCollectionId) {
        setSelectedCollectionId(null);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [openItemId, selectedCollectionId, selectedCollection]);

  function openCollection(c: BookCollection) {
    setSelectedCollectionId(c.id);
    if (c.items.length === 1) setOpenItemId(c.items[0].id);
  }

  function closeReader() {
    setOpenItemId(null);
    if (selectedCollection && selectedCollection.items.length === 1) setSelectedCollectionId(null);
  }

  const chip = (active: boolean, color = "#f0c040") => ({
    background: active ? `${color}22` : "rgba(255,255,255,0.05)",
    color: active ? color : "rgba(255,255,255,0.5)",
    border: `1px solid ${active ? `${color}55` : "rgba(255,255,255,0.08)"}`,
  });

  return (
    <div className="p-6 space-y-5">
      <p className="text-sm" style={{ color: "rgba(255,255,255,0.45)" }}>
        {loading
          ? "Carregando livros..."
          : `${collections.length} livro${collections.length !== 1 ? "s" : ""} disponíve${collections.length !== 1 ? "is" : "l"}`}
      </p>

      {error && (
        <div
          className="px-4 py-3 rounded-xl text-sm"
          style={{ background: "rgba(248,113,113,0.1)", color: "#fca5a5", border: "1px solid rgba(248,113,113,0.25)" }}
        >
          {error}
        </div>
      )}

      {!loading && !error && collections.length === 0 && (
        <div
          className="rounded-2xl py-14 text-center"
          style={{ background: "rgba(255,255,255,0.03)", border: "1px solid rgba(240,192,64,0.1)" }}
        >
          <p className="text-4xl mb-3">📚</p>
          <p className="text-base font-semibold text-white">Nenhum livro disponível ainda</p>
          <p className="text-sm mt-1" style={{ color: "rgba(255,255,255,0.45)" }}>
            Quando a escola disponibilizar livros para você, eles aparecerão aqui.
          </p>
        </div>
      )}

      {/* Filtro por disciplina */}
      {!loading && subjects.length + (hasNoSubject ? 1 : 0) > 1 && (
        <div className="flex flex-wrap gap-2">
          <button onClick={() => setFilter("all")} className="text-xs px-3 py-1.5 rounded-xl font-bold" style={chip(filter === "all")}>
            Todas ({collections.length})
          </button>
          {subjects.map((s) => {
            const key = subjectKey(s);
            const st = subjectStyle(s);
            const count = collections.filter((c) => c.subject && subjectKey(c.subject) === key).length;
            return (
              <button key={key} onClick={() => setFilter(key)} className="text-xs px-3 py-1.5 rounded-xl font-bold" style={chip(filter === key, st.color)}>
                {st.icon} {s} ({count})
              </button>
            );
          })}
          {hasNoSubject && (
            <button onClick={() => setFilter("none")} className="text-xs px-3 py-1.5 rounded-xl font-bold" style={chip(filter === "none")}>
              📚 Outros
            </button>
          )}
        </div>
      )}

      {/* Estante */}
      {!loading && collections.length > 0 && (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-4">
          {visible.map((collection) => {
            const st = subjectStyle(collection.subject);
            const teacher = isTeacherBook(collection);
            return (
              <button
                key={collection.id}
                onClick={() => openCollection(collection)}
                className="group text-left rounded-2xl overflow-hidden transition-all duration-150 hover:-translate-y-1 flex flex-col justify-start"
                style={{ background: "rgba(255,255,255,0.04)", border: `1px solid ${st.color}33` }}
              >
                {/* Capa */}
                <div
                  className="relative w-full aspect-[3/4] flex flex-col items-center justify-center gap-2 px-3"
                  style={{
                    background: `linear-gradient(160deg, ${st.color}55 0%, ${st.color}18 55%, rgba(10,22,56,0.6) 100%)`,
                    borderBottom: `1px solid ${st.color}33`,
                  }}
                >
                  <span className="absolute left-0 top-0 bottom-0 w-2" style={{ background: `${st.color}88` }} />
                  <span className="text-5xl transition-transform duration-150 group-hover:scale-110">{st.icon}</span>
                  <span
                    className="text-[11px] font-bold uppercase tracking-wider text-center leading-tight"
                    style={{ color: st.color }}
                  >
                    {subjectLabel(collection.subject) ?? "Livro"}
                  </span>
                  {teacher && (
                    <span
                      className="absolute top-2 right-2 text-[10px] font-bold px-2 py-0.5 rounded-full"
                      style={{ background: "rgba(96,165,250,0.9)", color: "#0a1638" }}
                    >
                      📘 Professor
                    </span>
                  )}
                </div>
                {/* Título */}
                <div className="px-3 py-2.5">
                  <p className="text-sm font-bold text-white leading-snug line-clamp-2">{collection.name}</p>
                  <p className="text-[11px] mt-1" style={{ color: "rgba(255,255,255,0.4)" }}>
                    {teacher ? "Livro do professor · " : ""}
                    {collection.items.length === 1
                      ? "Toque para ler"
                      : `${collection.items.length} partes`}
                  </p>
                </div>
              </button>
            );
          })}
        </div>
      )}

      {/* Lista de partes (livro com vários PDFs) */}
      {selectedCollection && !openItem && (
        <div
          className="fixed inset-0 z-40 flex items-center justify-center p-4 modal-backdrop"
          onClick={(e) => { if (e.target === e.currentTarget) setSelectedCollectionId(null); }}
        >
          <div className="w-full max-w-lg rounded-3xl p-5 space-y-4" style={{ background: "#0d1a3a", border: `1px solid ${subjectStyle(selectedCollection.subject).color}44` }}>
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <span className="text-3xl">{subjectStyle(selectedCollection.subject).icon}</span>
                <div className="min-w-0">
                  <p className="text-lg font-bold text-white truncate">{selectedCollection.name}</p>
                  <p className="text-xs" style={{ color: subjectStyle(selectedCollection.subject).color }}>
                    {subjectLabel(selectedCollection.subject) ?? "Livro"} · {selectedCollection.items.length} parte{selectedCollection.items.length !== 1 ? "s" : ""}
                  </p>
                </div>
              </div>
              <button
                onClick={() => setSelectedCollectionId(null)}
                className="text-xs px-3 py-1.5 rounded-lg font-semibold shrink-0"
                style={{ background: "rgba(255,255,255,0.08)", color: "rgba(255,255,255,0.6)" }}
              >
                ✕ Fechar
              </button>
            </div>

            {selectedCollection.items.length === 0 ? (
              <p className="text-sm text-center py-8" style={{ color: "rgba(255,255,255,0.5)" }}>
                Nenhum PDF disponível neste livro.
              </p>
            ) : (
              <div className="space-y-2 max-h-[60vh] overflow-y-auto">
                {selectedCollection.items.map((item) => (
                  <button
                    key={item.id}
                    onClick={() => setOpenItemId(item.id)}
                    className="w-full text-left flex items-center justify-between gap-3 rounded-2xl px-4 py-3 transition-colors hover:bg-white/10"
                    style={{ background: "rgba(255,255,255,0.04)", border: "1px solid rgba(255,255,255,0.08)" }}
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-white truncate">📄 {item.name}</p>
                      <p className="text-xs mt-0.5" style={{ color: "rgba(255,255,255,0.45)" }}>
                        {gradesLabel(item)}
                      </p>
                    </div>
                    <p className="text-xs shrink-0" style={{ color: "rgba(255,255,255,0.35)" }}>
                      {formatSize(item.file_size)} →
                    </p>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Leitura */}
      {openItem && selectedCollection && (
        <div
          className="fixed inset-0 z-50 flex flex-col"
          style={{ background: "rgba(0,0,0,0.92)", backdropFilter: "blur(12px)" }}
          onContextMenu={(e) => e.preventDefault()}
        >
          <div
            className="flex items-center justify-between gap-3 px-5 py-3 shrink-0"
            style={{ borderBottom: "1px solid rgba(255,255,255,0.08)" }}
          >
            <div className="flex items-center gap-3 min-w-0">
              <span className="text-2xl">{subjectStyle(selectedCollection.subject).icon}</span>
              <div className="min-w-0">
                <p className="text-sm font-bold text-white truncate">{itemTitle(selectedCollection, openItem)}</p>
                <p className="text-xs" style={{ color: "rgba(255,255,255,0.4)" }}>
                  {gradesLabel(openItem)}{gradesLabel(openItem) ? " · " : ""}somente leitura
                </p>
              </div>
            </div>
            <button
              onClick={closeReader}
              title="Fechar (Esc)"
              className="px-4 py-2 rounded-xl text-sm font-semibold shrink-0"
              style={{ background: "rgba(255,255,255,0.08)", color: "rgba(255,255,255,0.75)" }}
            >
              ✕ Fechar
            </button>
          </div>
          <div className="flex-1 min-h-0">
            <PdfViewer bookId={openItem.id} size={openItem.file_size} />
          </div>
        </div>
      )}
    </div>
  );
}

function itemTitle(collection: BookCollection, item: BookItem): string {
  if (item.name === collection.name || collection.items.length === 1) return collection.name;
  return `${collection.name} — ${item.name}`;
}

/** Baixa o arquivo avisando quanto já chegou. `size` = tamanho cadastrado, se a resposta não informar. */
async function readWithProgress(res: Response, size: number | null, onProgress: (percent: number) => void): Promise<Blob> {
  const total = Number(res.headers.get("Content-Length")) || Number(size) || 0;
  if (!res.body || !total) return res.blob();
  const reader = res.body.getReader();
  const parts: Uint8Array<ArrayBuffer>[] = [];
  let received = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    received += value.length;
    onProgress(Math.min(100, Math.floor((received / total) * 100)));
  }
  return new Blob(parts, { type: "application/pdf" });
}

function PdfViewer({ bookId, size }: { bookId: string; size: number | null }) {
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [percent, setPercent] = useState(0);

  useEffect(() => {
    let revoked = false;
    const abort = new AbortController(); // fechou o livro: para de baixar
    let currentUrl: string | null = null;
    (async () => {
      try {
        const token = typeof window !== "undefined" ? localStorage.getItem("cc_mission_token") : null;
        const res = await fetch(booksApi.fileUrl(bookId), {
          headers: token ? { Authorization: `Bearer ${token}` } : {},
          signal: abort.signal,
        });
        if (res.status === 404) throw new Error("Este livro não está disponível para você.");
        if (!res.ok) throw new Error("Não foi possível abrir o livro. Tente novamente.");
        const blob = await readWithProgress(res, size, (p) => { if (!revoked) setPercent(p); });
        if (revoked) return;
        currentUrl = URL.createObjectURL(blob);
        setBlobUrl(currentUrl);
      } catch (e) {
        if (revoked) return;
        // Queda de conexão chega com a mensagem do navegador, em inglês
        setError(e instanceof Error && !(e instanceof TypeError) && e.name !== "AbortError"
          ? e.message : "Não foi possível baixar o livro. Verifique a internet e abra de novo.");
      }
    })();
    return () => {
      revoked = true;
      abort.abort();
      if (currentUrl) URL.revokeObjectURL(currentUrl);
    };
  }, [bookId, size]);

  if (error) {
    return (
      <div className="flex items-center justify-center h-full text-sm" style={{ color: "#fca5a5" }}>
        {error}
      </div>
    );
  }
  if (!blobUrl) {
    return (
      <div className="flex flex-col items-center justify-center gap-3 h-full text-sm" style={{ color: "rgba(255,255,255,0.6)" }}>
        <p>{percent > 0 ? `Carregando livro… ${percent}%` : "Carregando livro…"}</p>
        <div className="w-56 h-1.5 rounded-full overflow-hidden" style={{ background: "rgba(255,255,255,0.1)" }}
          role="progressbar" aria-label="Carregando livro" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100}>
          <div className="h-full rounded-full" style={{ width: `${percent}%`, background: "#f0c040" }} />
        </div>
      </div>
    );
  }
  // #toolbar=0&navpanes=0 = esconde botões de download/print do visualizador nativo (Chrome/Edge).
  return (
    <iframe
      src={`${blobUrl}#toolbar=0&navpanes=0&scrollbar=1`}
      className="w-full h-full"
      title="Visualizador de PDF"
      onContextMenu={(e) => e.preventDefault()}
    />
  );
}
