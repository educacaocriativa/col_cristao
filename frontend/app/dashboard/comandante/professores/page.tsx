"use client";

import { useState } from "react";
import { useQuery } from "../../../_lib/useQuery";
import LoadError from "../../_components/LoadError";
import { usuariosApi, turmasApi, subjectsApi } from "../../../_lib/api";
import ResetPasswordButton from "../../_components/ResetPasswordButton";
import { notify } from "@/app/_lib/notify";
import { parseShift, turmaLabel } from "../../_lib/dashboardUtils";

interface Professor {
  id: string; name: string; email: string; role: string;
  whatsapp: string | null; active: boolean; created_at: string;
  school_name: string | null; profile_code: string | null; cpf: string | null;
  links?: { class_id: string; full_name: string; subjects: string[] }[];
}
interface Subject { id: string; name: string; color: string; icon: string; }
interface Turma   {
  id: string; full_name: string; name: string; grade_level_name: string; shift: string;
  subjects?: { subject_id: string; name: string }[];
}
type CsvResult = { row: number; name: string; success: boolean; error?: string; warnings?: string[] };

const norm = (v: string) => v.toLowerCase().replace(/\s+/g, " ").trim();

// Lê a célula "turmas" da planilha. O nome completo da turma tem " | "
// ("2º Ano | Turma Beta"), e "|" também separa várias turmas — então junta
// pedaços vizinhos até formar o nome de uma turma que existe. O turno pode vir
// depois do nome: "2º Ano | Turma Beta (tarde)".
function resolveTurmasCell(raw: string, turmas: Turma[]): { ids: string[]; warnings: string[] } {
  const named = (v: string) => {
    const full = turmas.filter(t => norm(t.full_name) === norm(v));
    return full.length ? full : turmas.filter(t => norm(t.name) === norm(v));
  };
  /** Turma com esse texto; um aviso, se o nome existe mas não dá para saber qual é; ou null. */
  const find = (v: string): { id: string } | { warning: string } | null => {
    let same = named(v);
    let shift: string | null = null;
    if (!same.length) {
      const m = v.match(/^(.+?)\s*[(·]\s*([^()·]+?)\s*\)?$/);
      shift = m ? parseShift(m[2]) : null;
      if (!m || !shift) return null;
      same = named(m[1]);
      if (!same.length) return null;
    }
    const found = shift ? same.filter(t => t.shift === shift) : same;
    if (found.length === 1) return { id: found[0].id };
    const options = same.map(turmaLabel).join("; ");
    return { warning: found.length
      ? `Há ${found.length} turmas chamadas ${v} (${options}). Escreva o nome completo com o turno, como "${found[0].full_name} (tarde)". Turma não vinculada.`
      : `${v}: não existe nesse turno (existe: ${options}). Turma não vinculada.` };
  };
  const ids: string[] = []; const warnings: string[] = [];
  for (const chunk of raw.split(";")) {
    const parts = chunk.split("|").map(x => x.trim()).filter(Boolean);
    let i = 0;
    while (i < parts.length) {
      let matched = false;
      for (let j = parts.length; j > i; j--) {
        const r = find(parts.slice(i, j).join(" | "));
        if (!r) continue;
        if ("warning" in r) warnings.push(r.warning);
        else if (!ids.includes(r.id)) ids.push(r.id);
        i = j; matched = true; break;
      }
      if (!matched) { warnings.push(`Turma não encontrada: ${parts[i]}`); i++; }
    }
  }
  return { ids, warnings };
}

function resolveSubjectsCell(raw: string, subjects: Subject[]): { ids: string[]; unknown: string[] } {
  const map = new Map(subjects.map(s => [norm(s.name), s.id]));
  const ids: string[] = []; const unknown: string[] = [];
  for (const part of raw.split(/[|;]/).map(x => x.trim()).filter(Boolean)) {
    const id = map.get(norm(part));
    if (id) { if (!ids.includes(id)) ids.push(id); } else unknown.push(part);
  }
  return { ids, unknown };
}

const EMPTY_PROF = { name: "", email: "", cpf: "", whatsapp: "" };

function getInitials(name: string) {
  return name.split(" ").map(n => n[0]).join("").slice(0, 2).toUpperCase();
}

export default function ProfessoresPage() {
  const [search,   setSearch]   = useState("");
  const [filter,   setFilter]   = useState<"all" | "active" | "inactive">("all");
  const [selected, setSelected] = useState<string | null>(null);

  // ── Create modal (3 steps) ────────────────────────────────────
  const [modalStep,      setModalStep]      = useState(0); // 0=closed 1=dados 2=disciplinas 3=turmas
  const [profForm,       setProfForm]       = useState({ ...EMPTY_PROF });
  const [saving,         setSaving]         = useState(false);
  const [newProfId,      setNewProfId]      = useState("");
  const [selSubjects,    setSelSubjects]    = useState<string[]>([]);
  const [selTurmas,      setSelTurmas]      = useState<string[]>([]);
  const [linking,        setLinking]        = useState(false);
  const [created,        setCreated]        = useState<{ name: string; profileCode: string | null; password: string } | null>(null);
  const [linkIssues,     setLinkIssues]     = useState<string[]>([]);
  const [linkTarget,     setLinkTarget]     = useState<Professor | null>(null); // "Vincular turmas" de quem já existe
  const [linkedCount,    setLinkedCount]    = useState(0); // turmas em que o vínculo deu certo

  // ── Editar / desativar ────────────────────────────────────────
  const [editing,   setEditing]   = useState<Professor | null>(null);
  const [editForm,  setEditForm]  = useState({ name: "", email: "", whatsapp: "" });
  const [editSaving, setEditSaving] = useState(false);
  const [busyId,    setBusyId]    = useState<string | null>(null);

  // CSV import state
  const [csvModal,     setCsvModal]     = useState(false);
  const [csvRows,      setCsvRows]      = useState<Record<string, string>[]>([]);
  const [csvImporting, setCsvImporting] = useState(false);
  const [csvResults,   setCsvResults]   = useState<CsvResult[] | null>(null);

  const { data: professores, loading, error: profError, refetch } = useQuery<Professor[]>(
    () => usuariosApi.list({ role: "professor" }) as Promise<Professor[]>, []
  );
  const { data: subjects, error: subjectsError, refetch: retrySubjects } = useQuery<Subject[]>(
    () => subjectsApi.list() as Promise<Subject[]>, []
  );
  const { data: turmas, error: turmasError, refetch: retryTurmas } = useQuery<Turma[]>(
    () => turmasApi.list() as Promise<Turma[]>, []
  );

  const filtered = (professores ?? []).filter(t =>
    (filter === "all" || (filter === "active" ? t.active : !t.active)) &&
    (!search || t.name.toLowerCase().includes(search.toLowerCase()) ||
      (t.email ?? "").toLowerCase().includes(search.toLowerCase()))
  );

  // ── Create modal handlers ─────────────────────────────────────

  function openCreate() {
    setProfForm({ ...EMPTY_PROF });
    setSelSubjects([]);
    setSelTurmas([]);
    setNewProfId("");
    setCreated(null);
    setLinkIssues([]);
    setModalStep(1);
  }

  // Vincular turmas de um professor já cadastrado: reaproveita as etapas 2 e 3
  function openLinkTurmas(t: Professor) {
    setLinkTarget(t);
    setNewProfId(t.id);
    setCreated(null);
    setSelSubjects([]);
    setSelTurmas([]);
    setLinkIssues([]);
    setModalStep(2);
  }

  function closeCreateModal() {
    setLinkTarget(null);
    setModalStep(0);
    setNewProfId("");
    setSelSubjects([]);
    setSelTurmas([]);
    setCreated(null);
    setLinkIssues([]);
  }

  async function handleCreateProf() {
    if (!profForm.name.trim() || !profForm.email.trim()) return;
    setSaving(true);
    try {
      const res = await usuariosApi.create({
        name: profForm.name.trim(),
        email: profForm.email.trim(),
        cpf: profForm.cpf.trim() || undefined,
        whatsapp: profForm.whatsapp.trim() || undefined,
        role: "professor",
      }) as { id: string; profileCode: string | null; initialPassword: string };
      setNewProfId(res.id);
      setCreated({ name: profForm.name.trim(), profileCode: res.profileCode, password: res.initialPassword });
      setModalStep(2);
      refetch();
    } catch (err) {
      notify(err instanceof Error ? err.message : "Erro ao criar professor.");
    } finally {
      setSaving(false);
    }
  }

  function toggleSubject(id: string) {
    setSelSubjects(prev => prev.includes(id) ? prev.filter(s => s !== id) : [...prev, id]);
  }

  function toggleTurma(id: string) {
    setSelTurmas(prev => prev.includes(id) ? prev.filter(t => t !== id) : [...prev, id]);
  }

  async function handleLinkTurmas() {
    setLinking(true);
    const issues: string[] = [];
    let linked = 0;
    for (const classId of selTurmas) {
      const turmaName = (turmas ?? []).filter(t => t.id === classId).map(turmaLabel)[0] ?? "Turma";
      try {
        const res = await turmasApi.assignProfessor(classId, newProfId, selSubjects) as { issues?: string[]; classLinked?: boolean };
        issues.push(...(res.issues ?? []));
        if (res.classLinked) linked++;
      } catch (err) {
        issues.push(`${turmaName}: ${err instanceof Error ? err.message : "erro ao vincular"}`);
      }
    }
    setLinking(false);
    setLinkedCount(linked);
    setLinkIssues(issues);
    setModalStep(4);
    refetch();
  }

  // Disciplinas escolhidas que a turma tem / não tem (opção: só vincula o que a turma já tem)
  function turmaFit(tc: Turma) {
    const have = new Set((tc.subjects ?? []).map(s => s.subject_id));
    const names = new Map((subjects ?? []).map(s => [s.id, s.name]));
    return {
      has: selSubjects.filter(id => have.has(id)).map(id => names.get(id) ?? ""),
      missing: selSubjects.filter(id => !have.has(id)).map(id => names.get(id) ?? ""),
    };
  }

  async function copyPassword(password: string) {
    try { await navigator.clipboard.writeText(password); } catch { /* sem permissão: só mostra */ }
    notify(`Senha inicial copiada: ${password}\n\nSe o professor já trocou a senha, esta não funciona mais.`);
  }

  // ── Editar / desativar handlers ───────────────────────────────

  function openEdit(t: Professor) {
    setEditing(t);
    setEditForm({ name: t.name, email: t.email ?? "", whatsapp: t.whatsapp ?? "" });
  }

  async function handleSaveEdit() {
    if (!editing) return;
    setEditSaving(true);
    try {
      await usuariosApi.update(editing.id, {
        name: editForm.name.trim(),
        email: editForm.email.trim(),
        whatsapp: editForm.whatsapp.trim() || null,
      });
      setEditing(null);
      refetch();
    } catch (err) {
      notify(err instanceof Error ? err.message : "Erro ao salvar professor.");
    } finally {
      setEditSaving(false);
    }
  }

  async function handleToggleActive(t: Professor) {
    if (t.active && !confirm(`Desativar ${t.name}?\n\nO professor não conseguirá mais entrar no sistema (e sai na hora, se estiver logado). Turmas e lançamentos ficam guardados.`)) return;
    setBusyId(t.id);
    try {
      await usuariosApi.update(t.id, { active: !t.active });
      refetch();
    } catch (err) {
      notify(err instanceof Error ? err.message : "Erro ao alterar o status do professor.");
    } finally {
      setBusyId(null);
    }
  }

  // ── CSV handlers ──────────────────────────────────────────────

  function downloadTemplate() {
    const SEP = ';';
    const subNames   = (subjects ?? []).slice(0, 3).map(s => s.name).join('|') || 'Matemática|Português';
    const turmaNames = (turmas   ?? []).slice(0, 2).map(t => t.full_name).join('|') || '6º Ano Cativante|7º Ano Explorador';
    const header  = `nome${SEP}email${SEP}cpf${SEP}whatsapp${SEP}disciplinas${SEP}turmas`;
    const example = `João Silva${SEP}joao@escola.edu.br${SEP}000.000.000-00${SEP}(41) 99999-0000${SEP}${subNames}${SEP}${turmaNames}`;
    const note = [
      '# Separador de colunas: ponto-e-vírgula (;)',
      '# Separador de múltiplos valores dentro da célula: pipe (|)',
      '# Colunas obrigatórias: nome, email',
      '# A senha é gerada automaticamente: CódigoPerfil@3primeirosDigitosCPF',
      `# Disciplinas disponíveis: ${(subjects ?? []).map(s => s.name).join('; ')}`,
      '# Turmas com o mesmo nome em dois turnos: escreva o turno depois do nome, como 2º Ano | Turma Beta (tarde)',
      `# Turmas disponíveis: ${(turmas ?? []).map(turmaLabel).join('; ')}`,
    ].join('\n');
    const csv = `${note}\n${header}\n${example}\n`;
    const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = 'modelo_importacao_professores.csv'; a.click();
    URL.revokeObjectURL(url);
  }

  function parseCsvLine(line: string): string[] {
    const result: string[] = []; let current = ''; let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') { if (inQuotes && line[i + 1] === '"') { current += '"'; i++; } else { inQuotes = !inQuotes; } }
      else if ((ch === ',' || ch === ';') && !inQuotes) { result.push(current.trim()); current = ''; }
      else { current += ch; }
    }
    result.push(current.trim());
    return result;
  }

  function handleCsvFile(file: File) {
    const reader = new FileReader();
    reader.onload = (e) => {
      const text = (e.target?.result as string) ?? '';
      const lines = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim().split('\n')
        .filter(l => l.trim() && !l.trim().startsWith('#'));
      if (lines.length < 2) { notify('Arquivo CSV vazio ou sem dados.'); return; }
      const headers = parseCsvLine(lines[0]).map(h => h.toLowerCase().trim().replace(/^\uFEFF/, ''));
      const rows = lines.slice(1).map(line => {
        const vals = parseCsvLine(line);
        const obj: Record<string, string> = {};
        headers.forEach((h, i) => { obj[h] = vals[i] ?? ''; });
        return obj;
      }).filter(r => Object.values(r).some(v => v.trim()));
      setCsvRows(rows); setCsvResults(null);
    };
    reader.readAsText(file, 'utf-8');
  }

  async function handleCsvImport() {
    if (csvRows.length === 0) return;
    setCsvImporting(true);
    try {
      const frontWarnings: string[][] = [];
      const payload = csvRows.map(r => {
        const discRaw   = r['disciplinas'] || r['disciplina'] || '';
        const turmaRaw  = r['turmas']      || r['turma']      || '';
        const subs  = resolveSubjectsCell(discRaw, subjects ?? []);
        const tms   = resolveTurmasCell(turmaRaw, turmas ?? []);
        frontWarnings.push([
          ...subs.unknown.map(x => `Disciplina não encontrada: ${x}`),
          ...tms.warnings,
        ]);
        const subjectIds = subs.ids;
        const classIds   = tms.ids;
        return {
          name:        r['nome']     || r['name']  || '',
          email:       r['email']    || '',
          cpf:         r['cpf']      || '',
          whatsapp:    r['whatsapp'] || '',
          role:        'professor',
          subject_ids: subjectIds,
          class_ids:   classIds,
        };
      });
      const res = await usuariosApi.importBulk(payload) as { results: CsvResult[]; successCount: number };
      setCsvResults(res.results.map(r => {
        const warnings = r.success ? [...(frontWarnings[r.row - 1] ?? []), ...(r.warnings ?? [])] : [];
        return { ...r, warnings };
      }));
      if (res.successCount > 0) refetch();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erro na importação.');
    } finally {
      setCsvImporting(false);
    }
  }

  function closeCsvModal() { setCsvModal(false); setCsvRows([]); setCsvResults(null); }

  // ── Render ────────────────────────────────────────────────────

  return (
    <div className="p-6 space-y-5">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-white" style={{ fontFamily: "'Space Grotesk',sans-serif" }}>
            Professores
          </h1>
          <p className="text-sm mt-0.5" style={{ color: "rgba(255,255,255,0.4)" }}>
            {loading ? "Carregando…" : profError ? "—" : `${(professores ?? []).filter(t => t.active).length} ativos · ${(professores ?? []).filter(t => !t.active).length} inativos`}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button onClick={() => { setCsvModal(true); setCsvRows([]); setCsvResults(null); }}
            className="flex items-center gap-2 px-4 py-3 rounded-xl font-bold text-sm"
            style={{ background: "rgba(240,192,64,0.1)", color: "#f0c040", border: "1px solid rgba(240,192,64,0.3)", fontFamily: "'Space Grotesk',sans-serif" }}>
            📥 Importar CSV
          </button>
          <button onClick={openCreate}
            className="px-5 py-3 rounded-xl font-bold text-sm"
            style={{ background: "linear-gradient(135deg,#f0c040,#eab308)", color: "#0a1638", fontFamily: "'Space Grotesk',sans-serif", boxShadow: "0 4px 20px rgba(240,192,64,0.3)" }}>
            + Cadastrar Professor
          </button>
        </div>
      </div>

      {/* Search + filter */}
      <div className="flex flex-wrap gap-3">
        <div className="relative flex-1 min-w-48">
          <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm" style={{ color: "rgba(255,255,255,0.3)" }}>🔍</span>
          <input type="text" placeholder="Buscar professor…" value={search}
            onChange={e => setSearch(e.target.value)}
            className="w-full pl-9 pr-4 py-2.5 rounded-xl text-sm text-white placeholder-white/30 outline-none"
            style={{ background: "rgba(255,255,255,0.06)", border: "1px solid rgba(255,255,255,0.1)" }}
          />
        </div>
        {(["all", "active", "inactive"] as const).map(f => (
          <button key={f} onClick={() => setFilter(f)}
            className="px-4 py-2.5 rounded-xl text-xs font-bold"
            style={{
              background: filter === f ? "rgba(240,192,64,0.15)" : "rgba(255,255,255,0.05)",
              color: filter === f ? "#f0c040" : "rgba(255,255,255,0.4)",
              border: `1px solid ${filter === f ? "rgba(240,192,64,0.35)" : "rgba(255,255,255,0.08)"}`,
            }}>
            {f === "all" ? "Todos" : f === "active" ? "Ativos" : "Inativos"}
          </button>
        ))}
      </div>

      {/* List */}
      {loading ? (
        <div className="flex justify-center py-12">
          <div className="w-8 h-8 border-2 border-t-transparent rounded-full animate-spin"
            style={{ borderColor: "#f0c040", borderTopColor: "transparent" }} />
        </div>
      ) : profError ? (
        <LoadError compact error={profError} onRetry={refetch} />
      ) : filtered.length === 0 ? (
        <div className="text-center py-12 rounded-2xl"
          style={{ background: "rgba(255,255,255,0.03)", border: "1px solid rgba(255,255,255,0.07)" }}>
          <div className="text-3xl mb-3">👨‍🏫</div>
          <p className="text-sm text-white font-semibold">Nenhum professor encontrado.</p>
          <p className="text-xs mt-1" style={{ color: "rgba(255,255,255,0.4)" }}>
            Clique em &quot;+ Cadastrar Professor&quot; ou use o CSV para importar vários de uma vez.
          </p>
        </div>
      ) : (
        <div className="space-y-2">
          {filtered.map(t => {
            const isOpen = selected === t.id;
            return (
              <div key={t.id} className="rounded-2xl overflow-hidden"
                style={{ background: "rgba(255,255,255,0.03)", border: "1px solid rgba(255,255,255,0.07)" }}>
                <button className="w-full flex items-center gap-3 px-4 py-4 text-left"
                  onClick={() => setSelected(isOpen ? null : t.id)}>
                  <div className="w-10 h-10 rounded-full flex items-center justify-center text-sm font-bold shrink-0"
                    style={{ background: "rgba(96,165,250,0.15)", color: "#60a5fa" }}>
                    {getInitials(t.name)}
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-semibold text-white">{t.name}</p>
                    <p className="text-xs truncate" style={{ color: "rgba(255,255,255,0.4)" }}>{t.email}</p>
                  </div>
                  <span className="text-xs px-2.5 py-1 rounded-full font-semibold shrink-0"
                    style={{ background: t.active ? "rgba(52,211,153,0.12)" : "rgba(248,113,113,0.12)", color: t.active ? "#34d399" : "#f87171" }}>
                    {t.active ? "Ativo" : "Inativo"}
                  </span>
                  <span className="text-xs ml-1" style={{ color: "rgba(255,255,255,0.3)" }}>{isOpen ? "▲" : "▼"}</span>
                </button>
                {isOpen && (
                  <div className="px-4 pb-4 space-y-3 border-t" style={{ borderColor: "rgba(255,255,255,0.07)" }}>
                    <div className="flex flex-wrap gap-4 pt-3">
                      <div>
                        <p className="text-xs" style={{ color: "rgba(255,255,255,0.35)" }}>Email</p>
                        <p className="text-sm text-white">{t.email}</p>
                      </div>
                      {t.whatsapp && (
                        <div>
                          <p className="text-xs" style={{ color: "rgba(255,255,255,0.35)" }}>WhatsApp</p>
                          <p className="text-sm text-white">{t.whatsapp}</p>
                        </div>
                      )}
                      {t.profile_code && (
                        <div>
                          <p className="text-xs" style={{ color: "rgba(255,255,255,0.35)" }}>Código</p>
                          <p className="text-sm font-mono" style={{ color: "#f0c040" }}>{t.profile_code}</p>
                        </div>
                      )}
                    </div>
                    <div>
                      <p className="text-xs mb-1" style={{ color: "rgba(255,255,255,0.35)" }}>Turmas</p>
                      {(t.links ?? []).length === 0 ? (
                        <p className="text-xs" style={{ color: "rgba(255,255,255,0.4)" }}>Nenhuma turma vinculada.</p>
                      ) : (
                        <div className="flex flex-wrap gap-1.5">
                          {t.links!.map(l => (
                            <span key={l.class_id} className="text-xs px-2.5 py-1 rounded-lg"
                              style={{ background: "rgba(96,165,250,0.1)", color: "#60a5fa" }}>
                              🚀 {l.full_name}{l.subjects.length ? ` · ${l.subjects.join(", ")}` : ""}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <ResetPasswordButton userId={t.id} userName={t.name} variant="pill" />
                      <button onClick={() => openLinkTurmas(t)}
                        className="text-xs px-3 py-2 rounded-lg font-semibold"
                        style={{ background: "rgba(139,92,246,0.12)", color: "#a78bfa", border: "1px solid rgba(139,92,246,0.25)" }}>
                        🔗 Vincular turmas
                      </button>
                      <button onClick={() => openEdit(t)}
                        className="text-xs px-3 py-2 rounded-lg font-semibold"
                        style={{ background: "rgba(240,192,64,0.12)", color: "#f0c040", border: "1px solid rgba(240,192,64,0.2)" }}>
                        ✏️ Editar
                      </button>
                      <button onClick={() => handleToggleActive(t)} disabled={busyId === t.id}
                        className="text-xs px-3 py-2 rounded-lg font-semibold disabled:opacity-50"
                        style={t.active
                          ? { background: "rgba(248,113,113,0.1)", color: "#f87171", border: "1px solid rgba(248,113,113,0.2)" }
                          : { background: "rgba(52,211,153,0.1)", color: "#34d399", border: "1px solid rgba(52,211,153,0.2)" }}>
                        {busyId === t.id ? "…" : t.active ? "🚫 Desativar" : "✅ Reativar"}
                      </button>
                      {t.whatsapp && (
                        <a href={`https://wa.me/55${t.whatsapp.replace(/\D/g, "")}`} target="_blank" rel="noreferrer"
                          className="text-xs px-3 py-2 rounded-lg font-semibold"
                          style={{ background: "rgba(52,211,153,0.1)", color: "#34d399" }}>
                          💬 WhatsApp
                        </a>
                      )}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* ── CREATE MODAL (3 steps) ── */}
      {modalStep > 0 && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 modal-backdrop"
          onClick={e => { if (e.target === e.currentTarget) closeCreateModal(); }}>
          <div className="w-full max-w-md rounded-3xl p-6 space-y-4 overflow-y-auto"
            style={{ background: "#0d1a3a", border: "1px solid rgba(240,192,64,0.2)", maxHeight: "92vh" }}>

            {/* Header */}
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-lg font-bold text-white" style={{ fontFamily: "'Space Grotesk',sans-serif" }}>
                  {linkTarget ? `Vincular turmas — ${linkTarget.name}` : modalStep === 1 ? "Cadastrar Professor" : modalStep === 2 ? "Disciplinas" : "Turmas"}
                </h2>
                <p className="text-xs mt-0.5" style={{ color: "rgba(255,255,255,0.35)" }}>
                  {modalStep === 4 ? (linkTarget ? "Resultado" : "Cadastro concluído") : linkTarget ? <>Passo {modalStep - 1} de 2 —{" "}
                  {modalStep === 2 ? "Disciplinas que vai lecionar" : "Turmas"}</> : <>Passo {modalStep} de 3 —{" "}
                  {modalStep === 1 ? "Dados do professor" : modalStep === 2 ? "Disciplinas que leciona" : "Turmas que vai atender"}</>}
                </p>
              </div>
              <button onClick={closeCreateModal}
                className="w-8 h-8 rounded-xl flex items-center justify-center"
                style={{ background: "rgba(255,255,255,0.08)", color: "rgba(255,255,255,0.5)" }}>✕</button>
            </div>

            {/* Step 1: Dados */}
            {modalStep === 1 && (
              <div className="space-y-3">
                {[
                  { key: "name",     label: "Nome *",       placeholder: "Nome completo",           type: "text" },
                  { key: "email",    label: "Email *",      placeholder: "professor@escola.edu.br", type: "email" },
                  { key: "cpf",      label: "CPF",          placeholder: "000.000.000-00",          type: "text" },
                  { key: "whatsapp", label: "WhatsApp",     placeholder: "(41) 99999-0000",         type: "text" },
                ].map(field => (
                  <div key={field.key}>
                    <label className="text-xs font-semibold mb-1.5 block" style={{ color: "rgba(255,255,255,0.5)" }}>{field.label}</label>
                    <input type={field.type} value={profForm[field.key as keyof typeof profForm]}
                      onChange={e => setProfForm(p => ({ ...p, [field.key]: e.target.value }))}
                      placeholder={field.placeholder}
                      className="w-full px-4 py-3 rounded-xl text-sm text-white placeholder-white/30 outline-none"
                      style={{ background: "rgba(255,255,255,0.07)", border: "1px solid rgba(255,255,255,0.1)" }}
                    />
                  </div>
                ))}
                <p className="text-xs" style={{ color: "rgba(255,255,255,0.3)" }}>
                  Senha gerada automaticamente: <span style={{ color: "#f0c040" }}>CódigoPerfil@3primeirosDigitosCPF</span>
                </p>
                <div className="flex gap-3 pt-1">
                  <button onClick={closeCreateModal}
                    className="flex-1 py-3.5 rounded-2xl font-semibold text-sm"
                    style={{ background: "rgba(255,255,255,0.06)", color: "rgba(255,255,255,0.5)" }}>
                    Cancelar
                  </button>
                  <button onClick={handleCreateProf}
                    disabled={!profForm.name.trim() || !profForm.email.trim() || saving}
                    className="flex-1 py-3.5 rounded-2xl font-bold text-sm disabled:opacity-50"
                    style={{ background: "linear-gradient(135deg,#f0c040,#eab308)", color: "#0a1638", fontFamily: "'Space Grotesk',sans-serif" }}>
                    {saving ? "Criando…" : "Próximo →"}
                  </button>
                </div>
              </div>
            )}

            {/* Step 2: Disciplinas */}
            {modalStep === 2 && (
              <div className="space-y-4">
                <p className="text-xs" style={{ color: "rgba(255,255,255,0.45)" }}>
                  Selecione as disciplinas que este professor leciona.
                </p>
                {subjectsError ? (
                  <LoadError compact what="as disciplinas" error={subjectsError} onRetry={retrySubjects} />
                ) : (subjects ?? []).length === 0 ? (
                  <div className="text-center py-6 rounded-2xl" style={{ background: "rgba(255,255,255,0.03)", border: "1px solid rgba(255,255,255,0.07)" }}>
                    <p className="text-sm" style={{ color: "rgba(255,255,255,0.4)" }}>Nenhuma disciplina cadastrada.</p>
                  </div>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    {(subjects ?? []).map(sub => {
                      const sel = selSubjects.includes(sub.id);
                      return (
                        <button key={sub.id} type="button" onClick={() => toggleSubject(sub.id)}
                          className="px-3 py-2 rounded-xl text-xs font-semibold transition-all"
                          style={{
                            background: sel ? `${sub.color || "#f0c040"}22` : "rgba(255,255,255,0.06)",
                            color: sel ? (sub.color || "#f0c040") : "rgba(255,255,255,0.5)",
                            border: `1px solid ${sel ? (sub.color || "#f0c040") + "55" : "rgba(255,255,255,0.1)"}`,
                          }}>
                          {sub.icon && <span className="mr-1">{sub.icon}</span>}{sub.name}
                          {sel && <span className="ml-1.5">✓</span>}
                        </button>
                      );
                    })}
                  </div>
                )}
                {selSubjects.length > 0 && (
                  <p className="text-xs" style={{ color: "#f0c040" }}>
                    {selSubjects.length} disciplina{selSubjects.length !== 1 ? "s" : ""} selecionada{selSubjects.length !== 1 ? "s" : ""}
                  </p>
                )}
                <div className="flex gap-3 pt-1">
                  <button onClick={() => { setSelSubjects([]); setModalStep(3); }}
                    className="flex-1 py-3.5 rounded-2xl font-semibold text-sm"
                    style={{ background: "rgba(255,255,255,0.06)", color: "rgba(255,255,255,0.5)" }}>
                    Pular
                  </button>
                  <button onClick={() => setModalStep(3)} disabled={selSubjects.length === 0}
                    className="flex-1 py-3.5 rounded-2xl font-bold text-sm disabled:opacity-50"
                    style={{ background: "linear-gradient(135deg,#f0c040,#eab308)", color: "#0a1638", fontFamily: "'Space Grotesk',sans-serif" }}>
                    Próximo →
                  </button>
                </div>
              </div>
            )}

            {/* Step 3: Turmas */}
            {modalStep === 3 && (
              <div className="space-y-4">
                <p className="text-xs" style={{ color: "rgba(255,255,255,0.45)" }}>
                  Selecione as turmas que este professor vai atender.
                  {selSubjects.length > 0 && " Só aparecem liberadas as turmas que têm pelo menos uma das disciplinas escolhidas — a grade da turma não é alterada."}
                </p>
                {turmasError ? (
                  <LoadError compact what="as turmas" error={turmasError} onRetry={retryTurmas} />
                ) : (turmas ?? []).length === 0 ? (
                  <div className="text-center py-6 rounded-2xl" style={{ background: "rgba(255,255,255,0.03)", border: "1px solid rgba(255,255,255,0.07)" }}>
                    <p className="text-sm" style={{ color: "rgba(255,255,255,0.4)" }}>Nenhuma turma cadastrada.</p>
                  </div>
                ) : (
                  <div className="space-y-2">
                    {(turmas ?? []).map(tc => {
                      const sel = selTurmas.includes(tc.id);
                      const fit = turmaFit(tc);
                      const blocked = selSubjects.length > 0 && fit.has.length === 0;
                      return (
                        <button key={tc.id} type="button" disabled={blocked}
                          onClick={() => toggleTurma(tc.id)}
                          className="w-full px-3 py-2 rounded-xl text-xs font-semibold text-left transition-all disabled:cursor-not-allowed"
                          style={{
                            background: sel ? "rgba(96,165,250,0.18)" : "rgba(255,255,255,0.06)",
                            color: blocked ? "rgba(255,255,255,0.25)" : sel ? "#60a5fa" : "rgba(255,255,255,0.6)",
                            border: `1px solid ${sel ? "rgba(96,165,250,0.4)" : "rgba(255,255,255,0.1)"}`,
                          }}>
                          <span>🚀 {turmaLabel(tc)}{sel && <span className="ml-1.5">✓</span>}
                            {linkTarget?.links?.some(l => l.class_id === tc.id) && (
                              <span className="ml-2 font-normal" style={{ color: "#34d399" }}>
                                (já leciona: {linkTarget.links.find(l => l.class_id === tc.id)!.subjects.join(", ") || "sem disciplina"})
                              </span>
                            )}
                          </span>
                          {selSubjects.length > 0 && (
                            <span className="block mt-0.5 font-normal" style={{ color: blocked ? "rgba(255,255,255,0.25)" : "rgba(255,255,255,0.4)" }}>
                              {blocked
                                ? "A turma não tem nenhuma das disciplinas escolhidas"
                                : `Vai lecionar: ${fit.has.join(", ")}${fit.missing.length ? ` · a turma não tem ${fit.missing.join(", ")}` : ""}`}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}
                {selTurmas.length > 0 && (
                  <p className="text-xs" style={{ color: "#60a5fa" }}>
                    {selTurmas.length} turma{selTurmas.length !== 1 ? "s" : ""} selecionada{selTurmas.length !== 1 ? "s" : ""}
                  </p>
                )}
                <div className="flex gap-3 pt-1">
                  <button onClick={() => { setSelTurmas([]); setLinkIssues([]); setModalStep(4); }} disabled={linking}
                    className="flex-1 py-3.5 rounded-2xl font-semibold text-sm disabled:opacity-50"
                    style={{ background: "rgba(255,255,255,0.06)", color: "rgba(255,255,255,0.5)" }}>
                    Pular
                  </button>
                  <button onClick={handleLinkTurmas} disabled={linking || selTurmas.length === 0}
                    className="flex-1 py-3.5 rounded-2xl font-bold text-sm disabled:opacity-50"
                    style={{ background: "linear-gradient(135deg,#f0c040,#eab308)", color: "#0a1638", fontFamily: "'Space Grotesk',sans-serif" }}>
                    {linking ? "Salvando…" : "Finalizar →"}
                  </button>
                </div>
              </div>
            )}

            {/* Step 4: Resumo */}
            {modalStep === 4 && linkTarget && (() => {
              // Resumo honesto: tudo, parte ou nada foi vinculado
              const none = linkedCount === 0;
              const partial = !none && linkedCount < selTurmas.length;   // alguma turma ficou de fora
              const withNotes = !none && !partial && linkIssues.length > 0; // todas, mas faltou alguma disciplina
              const [bg, border, color] = none
                ? ["rgba(248,113,113,0.06)", "rgba(248,113,113,0.25)", "#f87171"]
                : partial
                  ? ["rgba(251,191,36,0.06)", "rgba(251,191,36,0.25)", "#fbbf24"]
                  : ["rgba(52,211,153,0.06)", "rgba(52,211,153,0.2)", "#34d399"];
              const text = selTurmas.length === 0 ? "Nenhuma turma selecionada."
                : none ? `❌ Nenhum vínculo foi feito para ${linkTarget.name}.`
                : partial ? `⚠️ Vínculos salvos em parte: ${linkedCount} de ${selTurmas.length} turma${selTurmas.length !== 1 ? "s" : ""}.`
                : `✅ Vínculos de ${linkTarget.name} salvos (${linkedCount} turma${linkedCount !== 1 ? "s" : ""})${withNotes ? " — veja os avisos abaixo." : "."}`;
              return (
                <div className="rounded-2xl p-4" style={{ background: bg, border: `1px solid ${border}` }}>
                  <p className="text-sm font-bold" style={{ color }}>{text}</p>
                </div>
              );
            })()}
            {modalStep === 4 && (created || linkTarget) && (
              <div className="space-y-4">
                {created && (
                <div className="rounded-2xl p-4 space-y-2" style={{ background: "rgba(52,211,153,0.06)", border: "1px solid rgba(52,211,153,0.2)" }}>
                  <p className="text-sm font-bold" style={{ color: "#34d399" }}>✅ {created.name} cadastrado(a)</p>
                  {created.profileCode && (
                    <p className="text-xs" style={{ color: "rgba(255,255,255,0.6)" }}>
                      Código de acesso: <span className="font-mono font-bold text-white">{created.profileCode}</span>
                    </p>
                  )}
                  <p className="text-xs" style={{ color: "rgba(255,255,255,0.6)" }}>
                    Senha inicial: <span className="font-mono font-bold text-white">{created.password}</span>
                  </p>
                  <p className="text-xs" style={{ color: "rgba(255,255,255,0.35)" }}>
                    O professor entra com o e-mail ou com o código, usando esta senha.
                  </p>
                  <button onClick={() => copyPassword(created.password)}
                    className="text-xs px-3 py-2 rounded-lg font-semibold"
                    style={{ background: "rgba(96,165,250,0.12)", color: "#60a5fa", border: "1px solid rgba(96,165,250,0.2)" }}>
                    📋 Copiar senha
                  </button>
                </div>
                )}
                {linkIssues.length > 0 && (
                  <div role="alert" className="rounded-2xl p-4 space-y-1" style={{ background: "rgba(251,191,36,0.06)", border: "1px solid rgba(251,191,36,0.25)" }}>
                    <p className="text-xs font-bold" style={{ color: "#fbbf24" }}>⚠️ Vínculos que não foram feitos:</p>
                    {linkIssues.map((m, i) => <p key={i} className="text-xs" style={{ color: "rgba(255,255,255,0.6)" }}>• {m}</p>)}
                  </div>
                )}
                <button onClick={closeCreateModal}
                  className="w-full py-3.5 rounded-2xl font-bold text-sm"
                  style={{ background: "linear-gradient(135deg,#f0c040,#eab308)", color: "#0a1638", fontFamily: "'Space Grotesk',sans-serif" }}>
                  Concluir ✓
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ── EDIT MODAL ── */}
      {editing && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 modal-backdrop"
          onClick={e => { if (e.target === e.currentTarget) setEditing(null); }}>
          <div className="w-full max-w-md rounded-3xl p-6 space-y-4"
            style={{ background: "#0d1a3a", border: "1px solid rgba(240,192,64,0.2)" }}>
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold text-white" style={{ fontFamily: "'Space Grotesk',sans-serif" }}>✏️ Editar professor</h2>
              <button onClick={() => setEditing(null)}
                className="w-8 h-8 rounded-xl flex items-center justify-center"
                style={{ background: "rgba(255,255,255,0.08)", color: "rgba(255,255,255,0.5)" }}>✕</button>
            </div>
            {([
              { key: "name",     label: "Nome *",   type: "text" },
              { key: "email",    label: "Email *",  type: "email" },
              { key: "whatsapp", label: "WhatsApp", type: "text" },
            ] as const).map(field => (
              <div key={field.key}>
                <label className="text-xs font-semibold mb-1.5 block" style={{ color: "rgba(255,255,255,0.5)" }}>{field.label}</label>
                <input type={field.type} value={editForm[field.key]}
                  onChange={e => setEditForm(p => ({ ...p, [field.key]: e.target.value }))}
                  className="w-full px-4 py-3 rounded-xl text-sm text-white outline-none"
                  style={{ background: "rgba(255,255,255,0.07)", border: "1px solid rgba(255,255,255,0.1)" }} />
              </div>
            ))}
            <p className="text-xs" style={{ color: "rgba(255,255,255,0.3)" }}>
              Se trocar o e-mail, o professor passa a entrar com o novo e-mail (o código continua valendo).
            </p>
            <div className="flex gap-3 pt-1">
              <button onClick={() => setEditing(null)}
                className="flex-1 py-3.5 rounded-2xl font-semibold text-sm"
                style={{ background: "rgba(255,255,255,0.06)", color: "rgba(255,255,255,0.5)" }}>
                Cancelar
              </button>
              <button onClick={handleSaveEdit}
                disabled={!editForm.name.trim() || !editForm.email.trim() || editSaving}
                className="flex-1 py-3.5 rounded-2xl font-bold text-sm disabled:opacity-50"
                style={{ background: "linear-gradient(135deg,#f0c040,#eab308)", color: "#0a1638", fontFamily: "'Space Grotesk',sans-serif" }}>
                {editSaving ? "Salvando…" : "Salvar"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── CSV IMPORT MODAL ── */}
      {csvModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 modal-backdrop"
          onClick={e => { if (e.target === e.currentTarget) closeCsvModal(); }}>
          <div className="w-full max-w-xl rounded-3xl p-6 space-y-5 overflow-y-auto"
            style={{ background: "#0d1a3a", border: "1px solid rgba(240,192,64,0.2)", maxHeight: "92vh" }}>
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-lg font-bold text-white" style={{ fontFamily: "'Space Grotesk',sans-serif" }}>📥 Importar Professores via CSV</h2>
                <p className="text-xs mt-0.5" style={{ color: "rgba(255,255,255,0.35)" }}>Cadastre múltiplos professores de uma só vez</p>
              </div>
              <button onClick={closeCsvModal} className="w-8 h-8 rounded-xl flex items-center justify-center"
                style={{ background: "rgba(255,255,255,0.08)", color: "rgba(255,255,255,0.5)" }}>✕</button>
            </div>

            {/* Modelo */}
            <div className="rounded-2xl p-4 space-y-3" style={{ background: "rgba(240,192,64,0.05)", border: "1px solid rgba(240,192,64,0.15)" }}>
              <p className="text-sm font-bold" style={{ color: "#f0c040" }}>Modelo de Planilha</p>
              <div className="font-mono text-xs px-3 py-2 rounded-xl overflow-x-auto"
                style={{ background: "rgba(0,0,0,0.3)", color: "rgba(255,255,255,0.6)", whiteSpace: "nowrap" }}>
                nome · email · cpf · whatsapp · disciplinas · turmas
              </div>
              <p className="text-xs" style={{ color: "rgba(255,255,255,0.5)" }}>
                Obrigatórios: <span style={{ color: "#f0c040" }}>nome, email</span>.
                Separe várias disciplinas ou turmas com <span style={{ color: "#f0c040" }}>barra (|)</span>; o nome completo da turma pode ser usado (ex.: 2º Ano | Turma Beta).
                Se houver duas turmas com o mesmo nome, escreva o turno: <span style={{ color: "#f0c040" }}>2º Ano | Turma Beta (tarde)</span>.
              </p>
              <button onClick={downloadTemplate}
                className="flex items-center gap-2 px-4 py-2.5 rounded-xl font-bold text-sm"
                style={{ background: "linear-gradient(135deg,#f0c040,#eab308)", color: "#0a1638", fontFamily: "'Space Grotesk',sans-serif" }}>
                ⬇️ Baixar Modelo .CSV
              </button>
            </div>

            {/* Upload */}
            {!csvResults && (
              <label className="block w-full cursor-pointer rounded-2xl py-8 text-center"
                style={{ border: "2px dashed rgba(240,192,64,0.3)", background: "rgba(240,192,64,0.03)" }}>
                <input type="file" accept=".csv,text/csv" className="hidden"
                  onChange={e => { const f = e.target.files?.[0]; if (f) handleCsvFile(f); e.target.value = ''; }} />
                <p className="text-3xl mb-2">📂</p>
                <p className="text-sm font-semibold" style={{ color: "rgba(255,255,255,0.6)" }}>Clique para selecionar o arquivo CSV</p>
                <p className="text-xs mt-1" style={{ color: "rgba(255,255,255,0.3)" }}>Suporte a vírgula (,) e ponto-e-vírgula (;)</p>
              </label>
            )}

            {/* Preview */}
            {csvRows.length > 0 && !csvResults && (
              <div className="space-y-3">
                <p className="text-sm font-semibold text-white">{csvRows.length} professor{csvRows.length !== 1 ? "es" : ""} encontrado{csvRows.length !== 1 ? "s" : ""}</p>
                <div className="rounded-2xl overflow-hidden" style={{ border: "1px solid rgba(255,255,255,0.07)" }}>
                  <table className="w-full text-xs">
                    <thead><tr style={{ background: "rgba(255,255,255,0.05)" }}>
                      {["#", "Nome", "Email", "Disciplinas", "Turmas"].map(h => (
                        <th key={h} className="px-3 py-2 text-left font-semibold" style={{ color: "rgba(255,255,255,0.5)" }}>{h}</th>
                      ))}
                    </tr></thead>
                    <tbody>
                      {csvRows.slice(0, 10).map((r, i) => (
                        <tr key={i} style={{ borderTop: "1px solid rgba(255,255,255,0.05)" }}>
                          <td className="px-3 py-2" style={{ color: "rgba(255,255,255,0.3)" }}>{i + 1}</td>
                          <td className="px-3 py-2 font-semibold text-white max-w-[100px] truncate">{r['nome'] || r['name'] || '—'}</td>
                          <td className="px-3 py-2 max-w-[120px] truncate" style={{ color: "rgba(255,255,255,0.5)" }}>{r['email'] || '—'}</td>
                          <td className="px-3 py-2 max-w-[100px] truncate" style={{ color: "rgba(255,255,255,0.4)" }} title={r['disciplinas'] || ''}>{r['disciplinas'] || '—'}</td>
                          <td className="px-3 py-2 max-w-[100px] truncate" style={{ color: "rgba(255,255,255,0.4)" }} title={r['turmas'] || ''}>{r['turmas'] || '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {csvRows.length > 10 && (
                    <p className="px-3 py-2 text-xs text-center" style={{ color: "rgba(255,255,255,0.3)", borderTop: "1px solid rgba(255,255,255,0.05)" }}>
                      + {csvRows.length - 10} linha{csvRows.length - 10 !== 1 ? "s" : ""} não exibida{csvRows.length - 10 !== 1 ? "s" : ""}
                    </p>
                  )}
                </div>
                <div className="flex gap-3">
                  <button onClick={() => setCsvRows([])} className="flex-1 py-3 rounded-2xl font-semibold text-sm"
                    style={{ background: "rgba(255,255,255,0.06)", color: "rgba(255,255,255,0.5)" }}>Trocar arquivo</button>
                  <button onClick={handleCsvImport} disabled={csvImporting} className="flex-1 py-3 rounded-2xl font-bold text-sm disabled:opacity-50"
                    style={{ background: "linear-gradient(135deg,#f0c040,#eab308)", color: "#0a1638", fontFamily: "'Space Grotesk',sans-serif" }}>
                    {csvImporting ? "Importando…" : `Importar ${csvRows.length} Professor${csvRows.length !== 1 ? "es" : ""} →`}
                  </button>
                </div>
              </div>
            )}

            {/* Results */}
            {csvResults && (
              <div className="space-y-3">
                {(() => { const ok = csvResults.filter(r => r.success).length; const err = csvResults.filter(r => !r.success).length; return (
                  <div className="grid grid-cols-2 gap-3">
                    <div className="rounded-2xl py-4 text-center" style={{ background: "rgba(52,211,153,0.08)", border: "1px solid rgba(52,211,153,0.2)" }}>
                      <p className="text-2xl font-bold" style={{ color: "#34d399" }}>{ok}</p>
                      <p className="text-xs mt-1" style={{ color: "rgba(255,255,255,0.4)" }}>Importados com sucesso</p>
                    </div>
                    <div className="rounded-2xl py-4 text-center" style={{ background: err > 0 ? "rgba(248,113,113,0.08)" : "rgba(52,211,153,0.04)", border: `1px solid ${err > 0 ? "rgba(248,113,113,0.2)" : "rgba(52,211,153,0.1)"}` }}>
                      <p className="text-2xl font-bold" style={{ color: err > 0 ? "#f87171" : "#34d399" }}>{err}</p>
                      <p className="text-xs mt-1" style={{ color: "rgba(255,255,255,0.4)" }}>Com erro</p>
                    </div>
                  </div>
                ); })()}
                {csvResults.some(r => !r.success) && (
                  <div className="space-y-1.5">
                    <p className="text-xs font-semibold" style={{ color: "#f87171" }}>Linhas com erro:</p>
                    {csvResults.filter(r => !r.success).map(r => (
                      <div key={r.row} className="flex items-center gap-2 px-3 py-2 rounded-xl text-xs"
                        style={{ background: "rgba(248,113,113,0.06)", border: "1px solid rgba(248,113,113,0.15)" }}>
                        <span style={{ color: "rgba(255,255,255,0.4)" }}>Linha {r.row}</span>
                        <span className="font-semibold text-white">{r.name}</span>
                        <span style={{ color: "#f87171" }}>— {r.error}</span>
                      </div>
                    ))}
                  </div>
                )}
                {csvResults.some(r => r.success && r.warnings?.length) && (
                  <div className="space-y-1.5">
                    <p className="text-xs font-semibold" style={{ color: "#fbbf24" }}>Importados, mas com vínculos que não foram feitos:</p>
                    {csvResults.filter(r => r.success && r.warnings?.length).map(r => (
                      <div key={r.row} className="px-3 py-2 rounded-xl text-xs space-y-0.5"
                        style={{ background: "rgba(251,191,36,0.06)", border: "1px solid rgba(251,191,36,0.2)" }}>
                        <p><span style={{ color: "rgba(255,255,255,0.4)" }}>Linha {r.row}</span> <span className="font-semibold text-white">{r.name}</span></p>
                        {r.warnings!.map((w, i) => <p key={i} style={{ color: "#fbbf24" }}>• {w}</p>)}
                      </div>
                    ))}
                  </div>
                )}
                <button onClick={closeCsvModal} className="w-full py-3 rounded-2xl font-bold text-sm"
                  style={{ background: "linear-gradient(135deg,#f0c040,#eab308)", color: "#0a1638", fontFamily: "'Space Grotesk',sans-serif" }}>
                  Concluir ✓
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
