"use client";

import { useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import { booksApi, schoolsApi } from "../../../_lib/api";
import { notify } from "@/app/_lib/notify";
import LoadError from "../../_components/LoadError";
import { canonicalSubject, dedupeSubjects, subjectStyle } from "../../_lib/subjectStyle";

const MAX_PDF_MB = 400;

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

interface School {
  id: string;
  name: string;
  city: string;
  state: string;
}
interface GradeLevel {
  id: string;
  name: string;
  order_index: number;
  segment: string;
}

function formatSize(bytes: number | null): string {
  if (!bytes) return "-";
  const mb = bytes / (1024 * 1024);
  if (mb >= 1) return `${mb.toFixed(1)} MB`;
  return `${(bytes / 1024).toFixed(0)} KB`;
}

export default function LivrosAdminPage() {
  const [collections, setCollections] = useState<BookCollection[]>([]);
  const [schools, setSchools] = useState<School[]>([]);
  const [gradeLevels, setGradeLevels] = useState<GradeLevel[]>([]);
  const [subjectSuggestions, setSubjectSuggestions] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [showCollectionForm, setShowCollectionForm] = useState(false);
  const [editingCollection, setEditingCollection] = useState<BookCollection | null>(null); // null = criar
  const [editingItem, setEditingItem] = useState<BookItem | null>(null); // null = adicionar PDF
  const [itemCollection, setItemCollection] = useState<BookCollection | null>(
    null,
  );
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [name, setName] = useState("");
  const [subject, setSubject] = useState("");
  const [forAluno, setForAluno] = useState(true);
  const [forProfessor, setForProfessor] = useState(false);

  const [selectedSchools, setSelectedSchools] = useState<Set<string>>(new Set());
  const [selectedGrades, setSelectedGrades] = useState<Set<string>>(new Set());
  const [itemName, setItemName] = useState("");
  const [file, setFile] = useState<File | null>(null);

  const sortedSchools = useMemo(
    () => [...schools].sort((a, b) => a.name.localeCompare(b.name)),
    [schools],
  );
  const sortedGrades = useMemo(
    () => [...gradeLevels].sort((a, b) => a.order_index - b.order_index),
    [gradeLevels],
  );

  function refetch() {
    return booksApi
      .collections()
      .then((d) => setCollections(d as BookCollection[]));
  }

  /** Depois de gravar: se só a lista falhar, não pode parecer que a gravação falhou. */
  const refreshList = () => refetch().catch(() =>
    notify("Pronto, mas a lista não pôde ser atualizada. Recarregue a página para ver.", "info"));

  // O estado só muda quando as respostas chegam
  function loadAll() {
    return Promise.all([
      refetch(),
      schoolsApi.list().then((d) => setSchools(d as School[])),
      schoolsApi.gradeLevels().then((d) => setGradeLevels(d as GradeLevel[])),
      booksApi
        .subjectSuggestions()
        .then((d) => setSubjectSuggestions(dedupeSubjects(d ?? [])))
        .catch(() => {}),
    ])
      .then(() => setLoadError(null))
      .catch((err) => setLoadError(err instanceof Error ? err.message : "Erro desconhecido."))
      .finally(() => setLoading(false));
  }

  useEffect(() => {
    loadAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function openCollectionEdit(c: BookCollection) {
    setEditingCollection(c);
    setName(c.name);
    setSubject(c.subject ?? "");
    setForAluno(c.for_aluno);
    setForProfessor(c.for_professor);
    setError(null);
    setShowCollectionForm(true);
  }

  function openItemEdit(c: BookCollection, item: BookItem) {
    resetItemForm();
    setEditingItem(item);
    setItemName(item.name);
    setSelectedSchools(new Set(item.schools.map((s) => s.id)));
    setSelectedGrades(new Set(item.grade_levels.map((g) => g.id)));
    setItemCollection(c);
  }

  function resetCollectionForm() {
    setEditingCollection(null);
    setName("");
    setSubject("");
    setForAluno(true);
    setForProfessor(false);
    setError(null);
  }

  function resetItemForm() {
    setEditingItem(null);
    setSelectedSchools(new Set());
    setSelectedGrades(new Set());
    setItemName("");
    setFile(null);
    setError(null);
  }

  function toggleGrade(id: string) {
    const next = new Set(selectedGrades);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSelectedGrades(next);
  }

  function toggleSchool(id: string) {
    const next = new Set(selectedSchools);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSelectedSchools(next);
  }

  async function saveCollection() {
    setError(null);
    const missing: string[] = [];
    if (!name.trim()) missing.push("nome do livro");
    if (!forAluno && !forProfessor) missing.push("aluno e/ou professor");
    if (missing.length) {
      setError(`Preencha: ${missing.join(", ")}.`);
      return;
    }

    setSubmitting(true);
    try {
      const body = {
        name: name.trim(),
        subject: canonicalSubject(subject, subjectSuggestions) || null,
        for_aluno: forAluno,
        for_professor: forProfessor,
      };
      if (editingCollection) await booksApi.updateCollection(editingCollection.id, body);
      else await booksApi.createCollection(body);
      await refreshList();
      resetCollectionForm();
      setShowCollectionForm(false);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Erro ao salvar livro.",
      );
    } finally {
      setSubmitting(false);
    }
  }

  async function savePdfItem() {
    if (!itemCollection) return;
    setError(null);
    const missing: string[] = [];
    if (!itemName.trim()) missing.push("nome do PDF");
    if (selectedSchools.size === 0) missing.push("unidade");
    if (selectedGrades.size === 0) missing.push("ano escolar");
    if (!editingItem && !file) missing.push("PDF");
    if (missing.length) {
      setError(`Preencha: ${missing.join(", ")}.`);
      return;
    }
    if (file && file.size > MAX_PDF_MB * 1024 * 1024) {
      setError(`Arquivo muito grande (${formatSize(file.size)}). Limite: ${MAX_PDF_MB} MB.`);
      return;
    }

    setSubmitting(true);
    try {
      const schoolIds = Array.from(selectedSchools);
      const gradeIds = Array.from(selectedGrades);
      if (editingItem) {
        await booksApi.updateItem(editingItem.id, { name: itemName.trim(), school_ids: schoolIds, grade_level_ids: gradeIds });
      } else {
        const fd = new FormData();
        fd.append("item_name", itemName.trim());
        fd.append("file", file!);
        fd.append("school_ids", JSON.stringify(schoolIds));
        fd.append("grade_level_ids", JSON.stringify(gradeIds));
        await booksApi.addItem(itemCollection.id, fd);
      }
      await refreshList();
      resetItemForm();
      setItemCollection(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro ao salvar PDF.");
    } finally {
      setSubmitting(false);
    }
  }

  async function removeCollection(collection: BookCollection) {
    if (
      !confirm(
        `Remover o livro "${collection.name}" e todos os PDFs dentro dele?`,
      )
    )
      return;
    try {
      await booksApi.deleteCollection(collection.id);
      await refreshList();
    } catch (err) {
      notify(err instanceof Error ? err.message : "Erro ao remover livro.");
    }
  }

  async function removeItem(item: BookItem) {
    if (!confirm("Remover este PDF?")) return;
    try {
      await booksApi.delete(item.id);
      await refreshList();
    } catch (err) {
      notify(err instanceof Error ? err.message : "Erro ao remover PDF.");
    }
  }

  return (
    <div className="p-6 space-y-5">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <p className="text-sm" style={{ color: "rgba(255,255,255,0.45)" }}>
          {loading
            ? "Carregando..."
            : `${collections.length} livro${collections.length !== 1 ? "s" : ""}`}
        </p>
        <button
          onClick={() => {
            resetCollectionForm();
            setShowCollectionForm(true);
          }}
          className="px-5 py-3 rounded-xl font-bold text-sm"
          style={{
            background: "linear-gradient(135deg,#f0c040,#eab308)",
            color: "#0a1638",
            fontFamily: "'Space Grotesk',sans-serif",
          }}
        >
          + Criar Livro
        </button>
      </div>

      {!loading && loadError && (
        <LoadError compact error={loadError} onRetry={() => { setLoading(true); loadAll(); }} />
      )}

      {!loading && !loadError && collections.length === 0 && (
        <div
          className="rounded-2xl py-12 text-center"
          style={{
            background: "rgba(255,255,255,0.03)",
            border: "1px solid rgba(240,192,64,0.1)",
          }}
        >
          <p className="text-base font-semibold text-white">
            Nenhum livro cadastrado
          </p>
          <p
            className="text-sm mt-1"
            style={{ color: "rgba(255,255,255,0.4)" }}
          >
            Crie um livro e depois adicione os PDFs, escolhendo as unidades de cada um.
          </p>
        </div>
      )}

      <div className="space-y-3">
        {collections.map((collection) => (
          <div
            key={collection.id}
            className="rounded-2xl p-4"
            style={{
              background: "rgba(255,255,255,0.03)",
              border: "1px solid rgba(255,255,255,0.07)",
            }}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0 flex items-start gap-3">
                <span
                  className="w-10 h-12 rounded-lg flex items-center justify-center text-lg shrink-0"
                  style={{
                    background: `${subjectStyle(collection.subject).color}22`,
                    border: `1px solid ${subjectStyle(collection.subject).color}55`,
                  }}
                >
                  {subjectStyle(collection.subject).icon}
                </span>
                <div className="min-w-0">
                <p className="text-base font-bold text-white truncate">
                  {collection.name}
                </p>
                <p
                  className="text-xs mt-1"
                  style={{ color: "rgba(255,255,255,0.45)" }}
                >
                  {collection.subject ? `${collection.subject} | ` : ""}
                  {collection.for_aluno ? "Alunos" : ""}
                  {collection.for_aluno && collection.for_professor
                    ? " + "
                    : ""}
                  {collection.for_professor ? "Professores" : ""}
                  {" | "}
                  {collection.items.length} PDF
                  {collection.items.length !== 1 ? "s" : ""}
                </p>
                </div>
              </div>
              <div className="flex gap-2 shrink-0">
                <button
                  onClick={() => {
                    resetItemForm();
                    setItemCollection(collection);
                  }}
                  className="text-xs px-3 py-2 rounded-lg font-semibold"
                  style={{
                    background: "rgba(240,192,64,0.14)",
                    color: "#f0c040",
                  }}
                >
                  + PDF
                </button>
                <button
                  onClick={() => openCollectionEdit(collection)}
                  className="text-xs px-3 py-2 rounded-lg font-semibold"
                  style={{ background: "rgba(96,165,250,0.14)", color: "#93c5fd" }}
                >
                  Editar
                </button>
                <button
                  onClick={() => removeCollection(collection)}
                  className="text-xs px-3 py-2 rounded-lg font-semibold"
                  style={{
                    background: "rgba(248,113,113,0.12)",
                    color: "#f87171",
                  }}
                >
                  Remover
                </button>
              </div>
            </div>

            {collection.items.length === 0 ? (
              <p
                className="text-xs mt-4"
                style={{ color: "rgba(255,255,255,0.35)" }}
              >
                Nenhum PDF dentro deste livro ainda.
              </p>
            ) : (
              <div className="mt-4 space-y-2">
                {collection.items.map((item) => (
                  <div
                    key={item.id}
                    className="flex items-center justify-between gap-3 rounded-xl px-3 py-2"
                    style={{ background: "rgba(0,0,0,0.16)" }}
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-white truncate">
                        {item.name}
                      </p>
                      <p
                        className="text-xs mt-0.5"
                        style={{ color: "rgba(255,255,255,0.38)" }}
                      >
                        {item.schools.map((s) => s.name).join(", ") ||
                          "Unidade não informada"}{" | "}
                        {item.grade_levels.map((g) => g.name).join(" | ") ||
                          "Ano não informado"}{" "}
                        | {formatSize(item.file_size)}
                      </p>
                    </div>
                    <div className="flex gap-2 shrink-0">
                      <button
                        onClick={() => openItemEdit(collection, item)}
                        className="text-xs px-3 py-1.5 rounded-lg font-semibold"
                        style={{ background: "rgba(96,165,250,0.14)", color: "#93c5fd" }}
                      >
                        Editar
                      </button>
                      <button
                        onClick={() => removeItem(item)}
                        className="text-xs px-3 py-1.5 rounded-lg font-semibold"
                        style={{
                          background: "rgba(248,113,113,0.12)",
                          color: "#f87171",
                        }}
                      >
                        Remover
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        ))}
      </div>

      {showCollectionForm && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 modal-backdrop"
        >
          <div
            className="w-full max-w-xl rounded-3xl p-6 space-y-4"
            style={{
              background: "#0d1a3a",
              border: "1px solid rgba(240,192,64,0.2)",
            }}
          >
            <FormHeader
              title={editingCollection ? "Editar Livro" : "Criar Livro"}
              onClose={() => setShowCollectionForm(false)}
            />
            <Field label="Nome do livro *">
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Ex: Livro do professor"
                maxLength={255}
                className="input-base"
              />
            </Field>
            <Field label="Disciplina">
              <input
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                list="subject-suggestions"
                placeholder="Ex: Matemática"
                maxLength={150}
                className="input-base"
              />
              <datalist id="subject-suggestions">
                {subjectSuggestions.map((s) => (
                  <option key={s} value={s} />
                ))}
              </datalist>
            </Field>
            <Field label="Disponível para *">
              <div className="flex gap-4">
                <label className="flex items-center gap-2 text-sm text-white">
                  <input
                    type="checkbox"
                    checked={forAluno}
                    onChange={(e) => setForAluno(e.target.checked)}
                  />{" "}
                  Alunos
                </label>
                <label className="flex items-center gap-2 text-sm text-white">
                  <input
                    type="checkbox"
                    checked={forProfessor}
                    onChange={(e) => setForProfessor(e.target.checked)}
                  />{" "}
                  Professores
                </label>
              </div>
            </Field>
            <FormError error={error} />
            <FormActions
              onCancel={() => setShowCollectionForm(false)}
              onSubmit={saveCollection}
              submitting={submitting}
              submitLabel={editingCollection ? "Salvar" : "Criar"}
            />
          </div>
        </div>
      )}

      {itemCollection && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 modal-backdrop"
        >
          <div
            className="w-full max-w-2xl rounded-3xl p-6 space-y-4 overflow-y-auto"
            style={{
              background: "#0d1a3a",
              border: "1px solid rgba(240,192,64,0.2)",
              maxHeight: "92vh",
            }}
          >
            <FormHeader
              title={editingItem ? "Editar PDF" : `Adicionar PDF em ${itemCollection.name}`}
              onClose={() => setItemCollection(null)}
            />
            <Field
              label={`Unidades * (${selectedSchools.size} selecionada${selectedSchools.size !== 1 ? "s" : ""})`}
            >
              <div className="flex flex-wrap gap-2 max-h-40 overflow-y-auto">
                {sortedSchools.length > 1 && (
                  <button
                    type="button"
                    onClick={() => setSelectedSchools(
                      sortedSchools.every((s) => selectedSchools.has(s.id)) ? new Set() : new Set(sortedSchools.map((s) => s.id)),
                    )}
                    className="text-xs px-3 py-1.5 rounded-lg font-semibold"
                    style={{ background: "rgba(240,192,64,0.12)", color: "#f0c040", border: "1px solid rgba(240,192,64,0.3)" }}
                  >
                    {sortedSchools.every((s) => selectedSchools.has(s.id)) ? "Limpar" : "Todas as unidades"}
                  </button>
                )}
                {sortedSchools.map((school) => {
                  const selected = selectedSchools.has(school.id);
                  return (
                    <button
                      key={school.id}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => toggleSchool(school.id)}
                      className="text-xs px-3 py-1.5 rounded-lg font-semibold"
                      style={{
                        background: selected ? "rgba(96,165,250,0.2)" : "rgba(255,255,255,0.05)",
                        color: selected ? "#60a5fa" : "rgba(255,255,255,0.5)",
                        border: `1px solid ${selected ? "rgba(96,165,250,0.4)" : "rgba(255,255,255,0.08)"}`,
                      }}
                    >
                      {selected ? "✓ " : ""}
                      {school.name}
                    </button>
                  );
                })}
              </div>
            </Field>
            <Field label="Nome do PDF *">
              <input
                value={itemName}
                onChange={(e) => setItemName(e.target.value)}
                placeholder="Ex: Unidade 1 - Livro do professor"
                maxLength={255}
                className="input-base"
              />
            </Field>
            <Field
              label={`Anos escolares * (${selectedGrades.size} selecionado${selectedGrades.size !== 1 ? "s" : ""})`}
            >
              <div className="flex flex-wrap gap-2 max-h-40 overflow-y-auto">
                {sortedGrades.map((grade) => {
                  const selected = selectedGrades.has(grade.id);
                  return (
                    <button
                      key={grade.id}
                      type="button"
                      onClick={() => toggleGrade(grade.id)}
                      className="text-xs px-3 py-1.5 rounded-lg font-semibold"
                      style={{
                        background: selected
                          ? "rgba(96,165,250,0.2)"
                          : "rgba(255,255,255,0.05)",
                        color: selected ? "#60a5fa" : "rgba(255,255,255,0.5)",
                        border: `1px solid ${selected ? "rgba(96,165,250,0.4)" : "rgba(255,255,255,0.08)"}`,
                      }}
                    >
                      {selected ? "✓ " : ""}
                      {grade.name}
                    </button>
                  );
                })}
              </div>
            </Field>
            {editingItem ? (
              <p className="text-xs" style={{ color: "rgba(255,255,255,0.4)" }}>
                O arquivo continua o mesmo. Para trocar o PDF, remova este e adicione outro.
              </p>
            ) : (
            <Field label={`Arquivo PDF * (até ${MAX_PDF_MB} MB)`}>
              <label
                className="block w-full cursor-pointer rounded-xl py-5 text-center"
                style={{
                  border: "2px dashed rgba(240,192,64,0.3)",
                  background: "rgba(240,192,64,0.03)",
                }}
              >
                <input
                  type="file"
                  accept="application/pdf,.pdf"
                  className="hidden"
                  onChange={(e) => setFile(e.target.files?.[0] ?? null)}
                />
                <p
                  className="text-sm font-semibold"
                  style={{ color: file ? "#f0c040" : "rgba(255,255,255,0.6)" }}
                >
                  {file
                    ? file.name
                    : "Clique para selecionar o PDF"}
                </p>
                {file && (
                  <p
                    className="text-xs mt-1"
                    style={{ color: "rgba(255,255,255,0.4)" }}
                  >
                    {formatSize(file.size)}
                  </p>
                )}
              </label>
            </Field>
            )}
            <FormError error={error} />
            <FormActions
              onCancel={() => setItemCollection(null)}
              onSubmit={savePdfItem}
              submitting={submitting}
              submitLabel={editingItem ? "Salvar" : "Adicionar PDF"}
            />
          </div>
        </div>
      )}

      <style jsx>{`
        .input-base {
          width: 100%;
          padding: 10px 16px;
          border-radius: 12px;
          background: rgba(255, 255, 255, 0.07);
          border: 1px solid rgba(255, 255, 255, 0.1);
          color: white;
          outline: none;
          font-size: 14px;
        }
        .input-base::placeholder {
          color: rgba(255, 255, 255, 0.3);
        }
        select.input-base option {
          color: #0d1a3a;
        }
      `}</style>
    </div>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <label
        className="text-xs font-semibold mb-1.5 block"
        style={{ color: "rgba(255,255,255,0.5)" }}
      >
        {label}
      </label>
      {children}
    </div>
  );
}

function FormHeader({
  title,
  onClose,
}: {
  title: string;
  onClose: () => void;
}) {
  return (
    <div className="flex items-center justify-between gap-3">
      <h2
        className="text-lg font-bold text-white"
        style={{ fontFamily: "'Space Grotesk',sans-serif" }}
      >
        {title}
      </h2>
      <button
        onClick={onClose}
        className="w-8 h-8 rounded-xl flex items-center justify-center"
        style={{
          background: "rgba(255,255,255,0.08)",
          color: "rgba(255,255,255,0.5)",
        }}
      >
        x
      </button>
    </div>
  );
}

function FormError({ error }: { error: string | null }) {
  if (!error) return null;
  return (
    <div
      className="px-3 py-2 rounded-xl text-xs"
      style={{
        background: "rgba(248,113,113,0.1)",
        color: "#fca5a5",
        border: "1px solid rgba(248,113,113,0.25)",
      }}
    >
      {error}
    </div>
  );
}

function FormActions({
  onCancel,
  onSubmit,
  submitting,
  submitLabel,
}: {
  onCancel: () => void;
  onSubmit: () => void;
  submitting: boolean;
  submitLabel: string;
}) {
  return (
    <div className="flex gap-3 pt-2">
      <button
        onClick={onCancel}
        className="flex-1 py-3 rounded-2xl font-semibold text-sm"
        style={{
          background: "rgba(255,255,255,0.06)",
          color: "rgba(255,255,255,0.5)",
        }}
      >
        Cancelar
      </button>
      <button
        onClick={onSubmit}
        disabled={submitting}
        className="flex-1 py-3 rounded-2xl font-bold text-sm disabled:opacity-50"
        style={{
          background: "linear-gradient(135deg,#f0c040,#eab308)",
          color: "#0a1638",
          fontFamily: "'Space Grotesk',sans-serif",
        }}
      >
        {submitting ? "Salvando..." : submitLabel}
      </button>
    </div>
  );
}
