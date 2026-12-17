"use client";

import { useMemo, useRef, useState } from "react";
import { useQuery } from "../../../_lib/useQuery";
import LoadError from "../../_components/LoadError";
import { alunosApi, ApiError, turmasApi, usuariosApi } from "../../../_lib/api";
import ResetPasswordButton from "../../_components/ResetPasswordButton";
import React from "react";
import { notify } from "@/app/_lib/notify";
import { formatCpf, parseShift, shiftLabel, turmaLabel } from "../../_lib/dashboardUtils";

// ── tipos ──────────────────────────────────────────────────────
interface Aluno {
  id: string; name: string; email: string | null; whatsapp: string | null;
  active: boolean; internal_enrollment: string | null;
  birth_date: string | null; mother_name: string | null;
  mother_whatsapp: string | null; classes: string | null;
  profile_code: string | null; cpf: string | null;
  mother_email: string | null; father_name: string | null;
  father_email: string | null; father_whatsapp: string | null;
  mother_has_access?: boolean; father_has_access?: boolean;
  /** O e-mail já é de um responsável de outra unidade, que não enxerga este aluno. */
  mother_other_unit?: boolean; father_other_unit?: boolean;
  class_ids?: string[];
  rg?: string | null; sere_enrollment?: string | null;
  address?: string | null; address_number?: string | null; address_complement?: string | null;
  neighborhood?: string | null; city?: string | null; state?: string | null; zip_code?: string | null;
  student_email?: string | null; student_whatsapp?: string | null;
}
type CsvResult = {
  row: number; name: string; success: boolean; error?: string; warnings?: string[];
  profileCode?: string; password?: string; email?: string | null; internalEnrollment?: string | null;
};

const EMPTY_EDIT = {
  name: "", email: "", cpf: "", whatsapp: "", birth_date: "", internal_enrollment: "",
  rg: "", sere_enrollment: "", student_email: "", student_whatsapp: "",
  address: "", address_number: "", address_complement: "", neighborhood: "", city: "", state: "", zip_code: "",
  mother_name: "", mother_email: "", mother_whatsapp: "",
  father_name: "", father_email: "", father_whatsapp: "",
};

// "2016-03-15" → "15/03/2016" (sem passar por Date, que erra fuso e formato)
function formatBirth(v: string | null): string {
  const m = v?.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : "";
}
interface Turma { id: string; full_name: string; shift: string; }
const normName = (v: string) => v.toLowerCase().replace(/\s+/g, " ").trim();

/** Turma da linha da planilha. Na dúvida (mesmo nome em dois turnos) não escolhe: avisa. */
function findCsvTurma(turmas: Turma[], name: string, shiftText: string): { id?: string; warning?: string } {
  if (!name.trim()) return {};
  const fail = (why: string) => ({ warning: `${why} O aluno ficou sem turma.` });
  const same = turmas.filter((t) => normName(t.full_name) === normName(name));
  if (!same.length) return fail(`Turma não encontrada: ${name}.`);
  const shift = shiftText.trim() ? parseShift(shiftText) : null;
  if (shiftText.trim() && !shift) return fail(`Turno não reconhecido: ${shiftText} (use manhã, tarde, noturno ou integral).`);
  const found = shift ? same.filter((t) => t.shift === shift) : same;
  const shifts = same.map((t) => shiftLabel(t.shift)).join(", ");
  if (!found.length) return fail(`${name} não existe no turno ${shiftLabel(shift!)} (existe em: ${shifts}).`);
  if (found.length > 1) return fail(`Há ${found.length} turmas chamadas ${name} (${shifts}). Preencha a coluna turno.`);
  return { id: found[0].id };
}

const BRA_STATES = [
  "AC","AL","AP","AM","BA","CE","DF","ES","GO","MA","MT","MS",
  "MG","PA","PB","PR","PE","PI","RJ","RN","RS","RO","RR","SC",
  "SP","SE","TO",
];

const EMPTY_FORM = {
  // acesso
  name: "", email: "", cpf: "", whatsapp: "",
  // pessoal
  rg: "", birth_date: "",
  // endereço
  address: "", address_number: "", address_complement: "",
  neighborhood: "", city: "", state: "", zip_code: "",
  // matrícula
  internal_enrollment: "", sere_enrollment: "", class_id: "",
  // mãe
  mother_name: "", mother_email: "", mother_whatsapp: "",
  // pai
  father_name: "", father_email: "", father_whatsapp: "",
  // contato do aluno
  student_email: "", student_whatsapp: "",
};

function getInitials(name: string) {
  return name.split(" ").map(n => n[0]).join("").slice(0, 2).toUpperCase();
}

// ── página ─────────────────────────────────────────────────────
export default function AlunosAdminPage() {
  const [search,    setSearch]    = useState("");
  const [classFilter, setClassFilter] = useState("");
  const [showModal, setShowModal] = useState(false);
  const [form,      setForm]      = useState({ ...EMPTY_FORM });
  const [saving,    setSaving]    = useState(false);
  const [credentials, setCredentials] = useState<{ profileCode: string; password: string; name: string } | null>(null);
  const [activeSection, setActiveSection] = useState(0);
  // passo pós-matrícula: vincular à turma
  const [newAlunoId,   setNewAlunoId]   = useState("");
  const [newAlunoName, setNewAlunoName] = useState("");
  const [linkingClass, setLinkingClass] = useState(false);
  // filtro de ano/série no modal (seção 3 e passo 6)
  const [gradeFilter,  setGradeFilter]  = useState("");

  // CSV import state
  const [csvModal,     setCsvModal]     = useState(false);
  const [csvRows,      setCsvRows]      = useState<Record<string, string>[]>([]);
  const [csvImporting, setCsvImporting] = useState(false);
  const [csvResults,   setCsvResults]   = useState<CsvResult[] | null>(null);

  // Editar / desativar
  const [editing,    setEditing]    = useState<Aluno | null>(null);
  const [parentFor,    setParentFor]    = useState<Aluno | null>(null);
  // Fundo escuro das janelas: só fecha se o clique começou e terminou nele
  // (arrastar para selecionar texto e soltar fora da caixa não fecha mais)
  const pressedOnBackdrop = useRef(false);
  function backdropProps(close: () => void) {
    return {
      onMouseDown: (e: React.MouseEvent) => { pressedOnBackdrop.current = e.target === e.currentTarget; },
      onClick: (e: React.MouseEvent) => {
        if (pressedOnBackdrop.current && e.target === e.currentTarget) close();
        pressedOnBackdrop.current = false;
      },
    };
  }
  const [parentBusy,   setParentBusy]   = useState<"mae" | "pai" | null>(null);
  const [parentResult, setParentResult] = useState<{ name: string; email: string; password: string } | null>(null);
  const [editForm,   setEditForm]   = useState({ ...EMPTY_EDIT });
  const [editSaving, setEditSaving] = useState(false);
  // Trocar o e-mail do responsável mexe na conta dele: quem edita escolhe como
  const [guardianAsk, setGuardianAsk] = useState<{ message: string; canAll: boolean } | null>(null);
  const [busyId,     setBusyId]     = useState<string | null>(null);

  const { data: alunos, loading, error: alunosError, refetch } = useQuery<Aluno[]>(
    () => alunosApi.list() as Promise<Aluno[]>, []
  );
  const { data: turmas, error: turmasError, refetch: retryTurmas } = useQuery<Turma[]>(
    () => turmasApi.list() as Promise<Turma[]>, []
  );

  const filtered = useMemo(() => (alunos ?? []).filter(a =>
    (!classFilter || (a.class_ids ?? []).includes(classFilter)) &&
    (!search ||
      a.name.toLowerCase().includes(search.toLowerCase()) ||
      (a.internal_enrollment ?? "").includes(search) ||
      (a.email ?? "").toLowerCase().includes(search.toLowerCase()))
  ), [alunos, classFilter, search]);

  const f = (field: keyof typeof EMPTY_FORM, value: string) =>
    setForm(p => ({ ...p, [field]: value }));

  // Extrai anos únicos e turmas filtradas por ano
  const gradeNames = useMemo(() => {
    const seen = new Set<string>();
    return (turmas ?? []).reduce<string[]>((acc, t) => {
      const grade = t.full_name.split(" | ")[0]?.trim() ?? t.full_name;
      if (!seen.has(grade)) { seen.add(grade); acc.push(grade); }
      return acc;
    }, []);
  }, [turmas]);

  const turmasByGrade = useMemo(() =>
    (turmas ?? []).filter(t => {
      if (!gradeFilter) return false;
      return (t.full_name.split(" | ")[0]?.trim() ?? t.full_name) === gradeFilter;
    }), [turmas, gradeFilter]);

  async function handleSave() {
    if (!form.name.trim() || !form.email.trim() || !form.cpf.trim()) {
      setActiveSection(0); return;
    }
    if (form.cpf.replace(/\D/g, "").length !== 11) {
      setActiveSection(0); notify("CPF inválido: use os 11 números."); return;
    }
    setSaving(true);
    try {
      const res = await alunosApi.matricular(form) as { id: string; profileCode: string; password: string };
      setNewAlunoId(res.id);
      setNewAlunoName(form.name);
      setCredentials({ profileCode: res.profileCode, password: res.password, name: form.name });
      setForm({ ...EMPTY_FORM });
      // Avança para o passo de vínculo de turma (seção 6)
      setActiveSection(6);
      refetch();
    } catch (err) {
      notify(err instanceof Error ? err.message : "Erro ao matricular aluno.");
    } finally {
      setSaving(false);
    }
  }

  async function handleLinkClass(classId: string) {
    if (!classId || !newAlunoId) { setShowModal(false); return; }
    setLinkingClass(true);
    try {
      await turmasApi.addAluno(classId, newAlunoId);
      setShowModal(false);
      refetch();
    } catch (err) {
      // Fica no passo da turma para tentar de novo ou pular
      notify(`Não foi possível vincular à turma: ${err instanceof Error ? err.message : "erro desconhecido"}`);
    } finally {
      setLinkingClass(false);
    }
  }

  // ── Editar / desativar / copiar senha ───────────────────────────
  function openEdit(a: Aluno) {
    setEditing(a);
    setGuardianAsk(null);
    setEditForm({
      cpf: formatCpf(a.cpf), rg: a.rg ?? "", sere_enrollment: a.sere_enrollment ?? "",
      student_email: a.student_email ?? "", student_whatsapp: a.student_whatsapp ?? "",
      address: a.address ?? "", address_number: a.address_number ?? "", address_complement: a.address_complement ?? "",
      neighborhood: a.neighborhood ?? "", city: a.city ?? "", state: a.state ?? "", zip_code: a.zip_code ?? "",
      name: a.name ?? "", email: a.email ?? "", whatsapp: a.whatsapp ?? "",
      birth_date: a.birth_date ?? "", internal_enrollment: a.internal_enrollment ?? "",
      mother_name: a.mother_name ?? "", mother_email: a.mother_email ?? "", mother_whatsapp: a.mother_whatsapp ?? "",
      father_name: a.father_name ?? "", father_email: a.father_email ?? "", father_whatsapp: a.father_whatsapp ?? "",
    });
  }

  async function handleSaveEdit(guardianScope?: "all" | "only") {
    if (!editing) return;
    setEditSaving(true);
    try {
      const r = await alunosApi.update(editing.id, { ...editForm, guardian_scope: guardianScope }) as { message: string; accounts_moved?: number };
      if (r.accounts_moved) notify(r.message, "success", { sticky: true });
      setEditing(null);
      setGuardianAsk(null);
      refetch();
    } catch (err) {
      if (err instanceof ApiError && err.code === "GUARDIAN_EMAIL") {
        setGuardianAsk({ message: err.message, canAll: err.data.can_update_all === true });
        return;
      }
      setGuardianAsk(null);
      notify(err instanceof Error ? err.message : "Erro ao salvar aluno.");
    } finally {
      setEditSaving(false);
    }
  }

  async function handleToggleActive(a: Aluno) {
    if (a.active && !confirm(`Desativar ${a.name}?\n\nO aluno não conseguirá mais entrar no sistema (e sai na hora, se estiver logado). Turmas, notas e chamadas ficam guardadas.`)) return;
    setBusyId(a.id);
    try {
      await usuariosApi.update(a.id, { active: !a.active });
      refetch();
    } catch (err) {
      notify(err instanceof Error ? err.message : "Erro ao alterar o status do aluno.");
    } finally {
      setBusyId(null);
    }
  }

  // ── Acesso do responsável (conta "pais" criada a partir do e-mail da mãe/pai) ──
  async function createParentAccess(a: Aluno, which: "mae" | "pai", reset = false) {
    if (reset && !confirm("Gerar uma nova senha? A senha atual deste responsável deixa de funcionar.")) return;
    setParentBusy(which);
    try {
      const r = (reset
        ? await alunosApi.novaSenhaResponsavel(a.id, which)
        : await alunosApi.criarResponsavel(a.id, which)) as { name: string; email: string; password: string };
      setParentResult(r);
      refetch();
    } catch (err) {
      notify(err instanceof Error ? err.message : "Erro ao criar o acesso do responsável.");
    } finally {
      setParentBusy(null);
    }
  }

  async function copyParentAccess() {
    if (!parentResult) return;
    const text = `Acesso ao Colégio Cristão\nE-mail: ${parentResult.email}\nSenha: ${parentResult.password}`;
    try { await navigator.clipboard.writeText(text); notify("Dados de acesso copiados."); }
    catch { notify(text, "info", { sticky: true }); }
  }

  // Lista de acessos gerados na importação → CSV para entregar aos alunos
  function downloadAccesses() {
    const ok = (csvResults ?? []).filter(r => r.success && r.profileCode);
    const esc = (v: string) => `"${v.replace(/"/g, '""')}"`;
    const lines = [
      "nome;codigo;senha_inicial;email;matricula",
      ...ok.map(r => [r.name, r.profileCode ?? "", r.password ?? "", r.email ?? "", r.internalEnrollment ?? ""].map(esc).join(";")),
    ];
    const blob = new Blob(["\uFEFF" + lines.join("\n") + "\n"], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url; link.download = "acessos_alunos.csv"; link.click();
    URL.revokeObjectURL(url);
  }

  function skipLinkClass() {
    setShowModal(false);
    setNewAlunoId("");
  }

  // ── CSV handlers ─────────────────────────────────────────────

  function downloadAlunosTemplate() {
    const header = 'nome,email,cpf,whatsapp,rg,data_nascimento,matricula_interna,matricula_sere,turma,turno,nome_mae,email_mae,whatsapp_mae,nome_pai,email_pai,whatsapp_pai';
    const example = '"Alice Fernandes","alice@email.com","000.000.000-00","(41)99999-0000","00.000.000-0","2010-05-15","2025001","","","","Maria Fernandes","mae@email.com","(41)99999-0001","João Fernandes","pai@email.com","(41)99999-0002"';
    const note = `# Obrigatórios: nome, email, cpf | turma = nome completo da turma (ex: 6º Ano | Cativante) | turno = manhã, tarde, noturno ou integral (só é preciso se houver turmas com o mesmo nome)\n# Turmas disponíveis: ${(turmas ?? []).map(turmaLabel).join('; ')}`;
    const csv = `${note}\n${header}\n${example}\n`;
    const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a'); a.href = url; a.download = 'modelo_importacao_alunos.csv'; a.click();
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
    result.push(current.trim()); return result;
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
        const { id: classId, warning } = findCsvTurma(turmas ?? [], r['turma'] || '', r['turno'] || '');
        frontWarnings.push(warning ? [warning] : []);
        return {
          name:                r['nome']           || r['name'] || '',
          email:               r['email']          || '',
          cpf:                 r['cpf']            || '',
          whatsapp:            r['whatsapp']        || '',
          rg:                  r['rg']             || '',
          birth_date:          r['data_nascimento'] || r['nascimento'] || '',
          internal_enrollment: r['matricula_interna'] || '',
          sere_enrollment:     r['matricula_sere']    || '',
          class_id:            classId ?? '',
          mother_name:         r['nome_mae']    || '',
          mother_email:        r['email_mae']   || '',
          mother_whatsapp:     r['whatsapp_mae'] || '',
          father_name:         r['nome_pai']    || '',
          father_email:        r['email_pai']   || '',
          father_whatsapp:     r['whatsapp_pai'] || '',
        };
      });
      const res = await alunosApi.importBulk(payload) as { results: CsvResult[]; successCount: number };
      setCsvResults(res.results.map(r => ({
        ...r,
        warnings: r.success ? [...(frontWarnings[r.row - 1] ?? []), ...(r.warnings ?? [])] : [],
      })));
      if (res.successCount > 0) refetch();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erro na importação.');
    } finally {
      setCsvImporting(false);
    }
  }

  function closeCsvModal() { setCsvModal(false); setCsvRows([]); setCsvResults(null); }

  const SECTIONS = [
    "👤 Acesso", "📋 Pessoal", "🏠 Endereço", "🏫 Matrícula", "👩 Mãe", "👨 Pai", "🚀 Turma",
  ];

  return (
    <div className="p-6 space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-white" style={{ fontFamily: "'Space Grotesk',sans-serif" }}>
            Cosmonautas
          </h1>
          <p className="text-sm mt-0.5" style={{ color: "rgba(255,255,255,0.4)" }}>
            {loading ? "Carregando…" : `${(alunos ?? []).length} alunos matriculados`}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button onClick={() => { setCsvModal(true); setCsvRows([]); setCsvResults(null); }}
            className="px-4 py-3 rounded-xl font-bold text-sm"
            style={{ background: "rgba(240,192,64,0.1)", color: "#f0c040", border: "1px solid rgba(240,192,64,0.3)", fontFamily: "'Space Grotesk',sans-serif" }}>
            📥 Importar CSV
          </button>
          <button onClick={() => { setForm({ ...EMPTY_FORM }); setActiveSection(0); setShowModal(true); }}
            className="px-5 py-3 rounded-xl font-bold text-sm"
            style={{ background: "linear-gradient(135deg,#f0c040,#eab308)", color: "#0a1638", fontFamily: "'Space Grotesk',sans-serif", boxShadow: "0 4px 20px rgba(240,192,64,0.3)" }}>
            + Matricular Aluno
          </button>
        </div>
      </div>

      {/* Credentials banner pós-matrícula */}
      {credentials && (
        <div className="rounded-2xl px-5 py-4"
          style={{ background: "rgba(52,211,153,0.1)", border: "1px solid rgba(52,211,153,0.3)" }}>
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-sm font-bold text-white">✅ {credentials.name} matriculado(a) com sucesso!</p>
              <p className="text-xs mt-1" style={{ color: "rgba(255,255,255,0.5)" }}>
                Guarde as credenciais de acesso:
              </p>
              <div className="mt-2 flex flex-wrap gap-3">
                <div className="px-3 py-2 rounded-xl" style={{ background: "rgba(255,255,255,0.07)" }}>
                  <p className="text-xs" style={{ color: "rgba(255,255,255,0.4)" }}>Código de Perfil</p>
                  <p className="text-sm font-bold" style={{ color: "#f0c040" }}>{credentials.profileCode}</p>
                </div>
                <div className="px-3 py-2 rounded-xl" style={{ background: "rgba(255,255,255,0.07)" }}>
                  <p className="text-xs" style={{ color: "rgba(255,255,255,0.4)" }}>Senha Gerada</p>
                  <p className="text-sm font-bold font-mono" style={{ color: "#34d399" }}>{credentials.password}</p>
                </div>
                <button onClick={() => navigator.clipboard.writeText(`Código: ${credentials.profileCode}\nSenha: ${credentials.password}`)}
                  className="px-3 py-2 rounded-xl text-xs font-semibold"
                  style={{ background: "rgba(240,192,64,0.12)", color: "#f0c040", border: "1px solid rgba(240,192,64,0.25)" }}>
                  📋 Copiar
                </button>
              </div>
            </div>
            <button onClick={() => setCredentials(null)}
              className="w-7 h-7 rounded-lg flex items-center justify-center text-xs shrink-0"
              style={{ background: "rgba(255,255,255,0.08)", color: "rgba(255,255,255,0.5)" }}>✕</button>
          </div>
        </div>
      )}

      {/* Filters */}
      <div className="flex flex-wrap gap-3">
        <div className="relative flex-1 min-w-48">
          <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm" style={{ color: "rgba(255,255,255,0.3)" }}>🔍</span>
          <input type="text" placeholder="Nome, e-mail ou matrícula…" value={search}
            onChange={e => setSearch(e.target.value)}
            className="w-full pl-9 pr-4 py-2.5 rounded-xl text-sm text-white placeholder-white/30 outline-none"
            style={{ background: "rgba(255,255,255,0.06)", border: "1px solid rgba(255,255,255,0.1)" }}
          />
        </div>
        <select value={classFilter} onChange={e => setClassFilter(e.target.value)}
          className="px-3 py-2.5 rounded-xl text-sm text-white outline-none"
          style={{ background: "rgba(255,255,255,0.06)", border: "1px solid rgba(255,255,255,0.1)" }}>
          <option value="" style={{ background: "#0a1638" }}>Todas as turmas</option>
          {(turmas ?? []).map(t => (
            <option key={t.id} value={t.id} style={{ background: "#0a1638" }}>{turmaLabel(t)}</option>
          ))}
        </select>
      </div>

      {turmasError && !alunosError && <LoadError compact what="as turmas" error={turmasError} onRetry={retryTurmas} />}

      {!alunosError && <p className="text-xs" style={{ color: "rgba(255,255,255,0.3)" }}>
        {filtered.length} aluno{filtered.length !== 1 ? "s" : ""} encontrado{filtered.length !== 1 ? "s" : ""}
      </p>}

      {/* List */}
      {loading ? (
        <div className="flex justify-center py-12">
          <div className="w-8 h-8 border-2 border-t-transparent rounded-full animate-spin"
            style={{ borderColor: "#f0c040", borderTopColor: "transparent" }} />
        </div>
      ) : alunosError ? (
        <LoadError compact error={alunosError} onRetry={() => { refetch(); if (turmasError) retryTurmas(); }} />
      ) : (
        <div className="space-y-2">
          {filtered.length === 0 && (
            <div className="text-center py-12 rounded-2xl"
              style={{ background: "rgba(255,255,255,0.03)", border: "1px solid rgba(255,255,255,0.07)" }}>
              <div className="text-3xl mb-3">👨‍🚀</div>
              <p className="text-sm text-white font-semibold">Nenhum aluno encontrado.</p>
            </div>
          )}
          {filtered.map(a => (
            <div key={a.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3 rounded-xl"
              style={{ background: "rgba(255,255,255,0.03)", border: `1px solid ${a.active ? "rgba(255,255,255,0.06)" : "rgba(248,113,113,0.15)"}` }}>
              <div className="w-9 h-9 rounded-full flex items-center justify-center text-xs font-bold shrink-0"
                style={{ background: "rgba(52,211,153,0.12)", color: "#34d399" }}>
                {getInitials(a.name)}
              </div>
              <div className="flex-1 min-w-0 basis-40">
                <p className="text-sm font-semibold text-white">{a.name}</p>
                <p className="text-xs truncate" style={{ color: "rgba(255,255,255,0.35)" }}>
                  {a.email}
                  {a.internal_enrollment ? ` · Mat. ${a.internal_enrollment}` : ""}
                  {a.classes ? ` · ${a.classes}` : ""}
                </p>
              </div>
              {a.birth_date && (
                <span className="text-xs hidden sm:block shrink-0" style={{ color: "rgba(255,255,255,0.3)" }}>
                  {formatBirth(a.birth_date)}
                </span>
              )}
              {a.profile_code && (
                <span className="text-xs font-mono hidden md:block shrink-0" style={{ color: "#f0c040" }}>{a.profile_code}</span>
              )}
              <ResetPasswordButton userId={a.id} userName={a.name} />
              <button onClick={() => openEdit(a)} title="Editar aluno"
                className="w-8 h-8 rounded-lg flex items-center justify-center text-sm shrink-0"
                style={{ background: "rgba(240,192,64,0.1)", color: "#f0c040" }}>✏️</button>
              <button onClick={() => { setParentResult(null); setParentFor(a); }} title="Criar acesso do responsável"
                className="w-8 h-8 rounded-lg flex items-center justify-center text-sm shrink-0"
                style={{ background: "rgba(167,139,250,0.12)", color: "#a78bfa" }}>👪</button>
              <button onClick={() => handleToggleActive(a)} disabled={busyId === a.id}
                title={a.active ? "Desativar aluno" : "Reativar aluno"}
                className="px-2.5 h-8 rounded-lg flex items-center justify-center text-xs font-semibold shrink-0 disabled:opacity-50"
                style={a.active
                  ? { background: "rgba(248,113,113,0.1)", color: "#f87171" }
                  : { background: "rgba(52,211,153,0.1)", color: "#34d399" }}>
                {busyId === a.id ? "…" : a.active ? "🚫 Desativar" : "✅ Reativar"}
              </button>
              <span className="w-2 h-2 rounded-full shrink-0"
                style={{ background: a.active ? "#34d399" : "#f87171" }} />
              {a.mother_whatsapp && (
                <a href={`https://wa.me/55${a.mother_whatsapp.replace(/\D/g, "")}`}
                  target="_blank" rel="noreferrer"
                  className="w-8 h-8 rounded-lg flex items-center justify-center text-sm shrink-0"
                  style={{ background: "rgba(52,211,153,0.1)", color: "#34d399" }}
                  title="WhatsApp responsável">
                  💬
                </a>
              )}
            </div>
          ))}
        </div>
      )}

      {/* ── CSV IMPORT MODAL ── */}
      {csvModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 modal-backdrop"
          {...backdropProps(() => closeCsvModal())}>
          <div className="w-full max-w-2xl rounded-3xl p-6 space-y-5 overflow-y-auto"
            style={{ background: "#0d1a3a", border: "1px solid rgba(240,192,64,0.2)", maxHeight: "92vh" }}>
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-lg font-bold text-white" style={{ fontFamily: "'Space Grotesk',sans-serif" }}>📥 Importar Alunos via CSV</h2>
                <p className="text-xs mt-0.5" style={{ color: "rgba(255,255,255,0.35)" }}>Matricule múltiplos alunos de uma só vez</p>
              </div>
              <button onClick={closeCsvModal} className="w-8 h-8 rounded-xl flex items-center justify-center"
                style={{ background: "rgba(255,255,255,0.08)", color: "rgba(255,255,255,0.5)" }}>✕</button>
            </div>

            {/* Modelo */}
            <div className="rounded-2xl p-4 space-y-3" style={{ background: "rgba(240,192,64,0.05)", border: "1px solid rgba(240,192,64,0.15)" }}>
              <p className="text-sm font-bold" style={{ color: "#f0c040" }}>Modelo de Planilha</p>
              <div className="font-mono text-xs px-3 py-2 rounded-xl overflow-x-auto"
                style={{ background: "rgba(0,0,0,0.3)", color: "rgba(255,255,255,0.6)", whiteSpace: "nowrap" }}>
                nome · email · cpf · whatsapp · rg · data_nascimento · matricula_interna · matricula_sere · turma · turno · nome_mae · email_mae · whatsapp_mae · nome_pai · email_pai · whatsapp_pai
              </div>
              <p className="text-xs" style={{ color: "rgba(255,255,255,0.5)" }}>
                Obrigatório: <span style={{ color: "#f0c040" }}>nome</span> (recomendado: email e cpf). Data: DD/MM/AAAA.
                Sem CPF, a senha inicial é <span style={{ color: "#f0c040" }}>CÓDIGO@CC2</span>.
                A coluna <span style={{ color: "#f0c040" }}>turma</span> deve conter o nome completo da turma (ex: <em>6º Ano | Cativante</em>).
                Preencha <span style={{ color: "#f0c040" }}>turno</span> (manhã, tarde, noturno ou integral) quando houver turmas com o mesmo nome.
              </p>
              <button onClick={downloadAlunosTemplate}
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
                <p className="text-sm font-semibold text-white">{csvRows.length} aluno{csvRows.length !== 1 ? "s" : ""} encontrado{csvRows.length !== 1 ? "s" : ""}</p>
                <div className="rounded-2xl overflow-hidden" style={{ border: "1px solid rgba(255,255,255,0.07)" }}>
                  <table className="w-full text-xs">
                    <thead><tr style={{ background: "rgba(255,255,255,0.05)" }}>
                      {["#", "Nome", "Email", "CPF", "Turma"].map(h => (
                        <th key={h} className="px-3 py-2 text-left font-semibold" style={{ color: "rgba(255,255,255,0.5)" }}>{h}</th>
                      ))}
                    </tr></thead>
                    <tbody>
                      {csvRows.slice(0, 10).map((r, i) => (
                        <tr key={i} style={{ borderTop: "1px solid rgba(255,255,255,0.05)" }}>
                          <td className="px-3 py-2" style={{ color: "rgba(255,255,255,0.3)" }}>{i + 1}</td>
                          <td className="px-3 py-2 font-semibold text-white max-w-[120px] truncate">{r['nome'] || r['name'] || '—'}</td>
                          <td className="px-3 py-2 max-w-[140px] truncate" style={{ color: "rgba(255,255,255,0.5)" }}>{r['email'] || '—'}</td>
                          <td className="px-3 py-2" style={{ color: "rgba(255,255,255,0.5)" }}>{r['cpf'] || '—'}</td>
                          <td className="px-3 py-2 max-w-[120px] truncate" style={{ color: "rgba(255,255,255,0.5)" }}>{[r['turma'], r['turno']].filter(Boolean).join(' · ') || '—'}</td>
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
                    {csvImporting ? "Importando…" : `Importar ${csvRows.length} Aluno${csvRows.length !== 1 ? "s" : ""} →`}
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
                      <p className="text-xs mt-1" style={{ color: "rgba(255,255,255,0.4)" }}>Matriculados com sucesso</p>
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
                    <p className="text-xs font-semibold" style={{ color: "#fbbf24" }}>Matriculados, mas com aviso:</p>
                    {csvResults.filter(r => r.success && r.warnings?.length).map(r => (
                      <div key={r.row} className="px-3 py-2 rounded-xl text-xs"
                        style={{ background: "rgba(251,191,36,0.06)", border: "1px solid rgba(251,191,36,0.2)" }}>
                        <span style={{ color: "rgba(255,255,255,0.4)" }}>Linha {r.row}</span>{" "}
                        <span className="font-semibold text-white">{r.name}</span>
                        {r.warnings!.map((w, i) => <p key={i} style={{ color: "#fbbf24" }}>• {w}</p>)}
                      </div>
                    ))}
                  </div>
                )}
                {csvResults.some(r => r.success && r.profileCode) && (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-xs font-semibold" style={{ color: "#34d399" }}>Acessos gerados (entregue a cada aluno):</p>
                      <button onClick={downloadAccesses}
                        className="text-xs px-3 py-1.5 rounded-lg font-semibold"
                        style={{ background: "rgba(52,211,153,0.12)", color: "#34d399", border: "1px solid rgba(52,211,153,0.25)" }}>
                        ⬇️ Baixar acessos (CSV)
                      </button>
                    </div>
                    <div className="rounded-xl overflow-hidden" style={{ border: "1px solid rgba(255,255,255,0.07)" }}>
                      <table className="w-full text-xs">
                        <thead><tr style={{ background: "rgba(255,255,255,0.05)" }}>
                          {["Aluno", "Código", "Senha inicial", "Entra com"].map(h => (
                            <th key={h} className="px-3 py-2 text-left font-semibold" style={{ color: "rgba(255,255,255,0.5)" }}>{h}</th>
                          ))}
                        </tr></thead>
                        <tbody>
                          {csvResults.filter(r => r.success && r.profileCode).map(r => (
                            <tr key={r.row} style={{ borderTop: "1px solid rgba(255,255,255,0.05)" }}>
                              <td className="px-3 py-2 text-white">{r.name}</td>
                              <td className="px-3 py-2 font-mono" style={{ color: "#f0c040" }}>{r.profileCode}</td>
                              <td className="px-3 py-2 font-mono" style={{ color: "#34d399" }}>{r.password}</td>
                              <td className="px-3 py-2" style={{ color: "rgba(255,255,255,0.5)" }}>
                                {[r.email, r.internalEnrollment && `mat. ${r.internalEnrollment}`, "código"].filter(Boolean).join(" ou ")}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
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

      {/* ── MODAL ACESSO DO RESPONSÁVEL ── */}
      {parentFor && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 modal-backdrop"
          {...backdropProps(() => setParentFor(null))}>
          <div className="w-full max-w-lg rounded-3xl p-6 space-y-4"
            style={{ background: "#0d1a3a", border: "1px solid rgba(167,139,250,0.3)" }}>
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-lg font-bold text-white" style={{ fontFamily: "'Space Grotesk',sans-serif" }}>👪 Acesso do responsável</h2>
                <p className="text-xs mt-0.5" style={{ color: "rgba(255,255,255,0.4)" }}>{parentFor.name}</p>
              </div>
              <button onClick={() => setParentFor(null)}
                className="w-8 h-8 rounded-xl flex items-center justify-center"
                style={{ background: "rgba(255,255,255,0.08)", color: "rgba(255,255,255,0.5)" }}>✕</button>
            </div>

            {parentResult ? (
              <div className="space-y-3">
                <p className="text-sm" style={{ color: "#34d399" }}>✅ Acesso pronto para {parentResult.name}.</p>
                <div className="rounded-xl px-4 py-3 space-y-1 font-mono text-sm"
                  style={{ background: "rgba(255,255,255,0.05)", border: "1px solid rgba(255,255,255,0.1)" }}>
                  <p className="text-white">E-mail: {parentResult.email}</p>
                  <p className="text-white">Senha: {parentResult.password}</p>
                </div>
                <p className="text-xs" style={{ color: "rgba(255,255,255,0.45)" }}>
                  Anote ou copie agora: a senha não aparece de novo. O responsável entra com esse e-mail e vê notas, frequência, comunicados e o canal do aluno.
                </p>
                <div className="flex gap-2">
                  <button onClick={copyParentAccess}
                    className="flex-1 py-2.5 rounded-xl text-sm font-bold"
                    style={{ background: "linear-gradient(135deg,#f0c040,#eab308)", color: "#0a1638" }}>📋 Copiar acesso</button>
                  <button onClick={() => setParentResult(null)}
                    className="px-4 py-2.5 rounded-xl text-sm font-semibold"
                    style={{ background: "rgba(255,255,255,0.08)", color: "rgba(255,255,255,0.7)" }}>Voltar</button>
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                {(() => {
                  // Versão mais recente da lista (atualiza "Já tem acesso" depois de criar)
                  const cur = alunos?.find(x => x.id === parentFor.id) ?? parentFor;
                  return [
                    { which: "mae" as const, label: "Mãe", name: cur.mother_name, email: cur.mother_email, has: cur.mother_has_access, other: cur.mother_other_unit },
                    { which: "pai" as const, label: "Pai", name: cur.father_name, email: cur.father_email, has: cur.father_has_access, other: cur.father_other_unit },
                  ];
                })().map(p => (
                  <div key={p.which} className="flex items-center gap-3 rounded-xl px-4 py-3"
                    style={{ background: "rgba(255,255,255,0.04)", border: "1px solid rgba(255,255,255,0.08)" }}>
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-semibold text-white">{p.label}{p.name ? ` — ${p.name}` : ""}</p>
                      <p className="text-xs truncate" style={{ color: "rgba(255,255,255,0.45)" }}>
                        {p.email || "Sem e-mail cadastrado (use ✏️ Editar para incluir)"}
                      </p>
                      {p.other && (
                        <p className="text-xs mt-1" style={{ color: "#fbbf24" }}>
                          Este e-mail já tem conta em outra unidade e não enxerga este aluno. Use ✏️ Editar para cadastrar outro e-mail.
                        </p>
                      )}
                    </div>
                    {p.has ? (
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="text-xs font-semibold" style={{ color: "#34d399" }}>✓ Já tem acesso</span>
                        <button onClick={() => createParentAccess(parentFor, p.which, true)}
                          disabled={parentBusy !== null}
                          title="Gerar nova senha (a atual deixa de funcionar)"
                          className="px-3 py-2 rounded-lg text-xs font-bold disabled:opacity-40"
                          style={{ background: "rgba(240,192,64,0.12)", color: "#f0c040" }}>
                          {parentBusy === p.which ? "Gerando…" : "🔑 Nova senha"}
                        </button>
                      </div>
                    ) : (
                      <button onClick={() => createParentAccess(parentFor, p.which)}
                        disabled={!p.email || p.other || parentBusy !== null}
                        className="px-3 py-2 rounded-lg text-xs font-bold shrink-0 disabled:opacity-40"
                        style={{ background: "rgba(167,139,250,0.15)", color: "#a78bfa" }}>
                        {parentBusy === p.which ? "Criando…" : "Criar acesso"}
                      </button>
                    )}
                  </div>
                ))}
                <p className="text-xs" style={{ color: "rgba(255,255,255,0.35)" }}>
                  O acesso usa o e-mail da ficha do aluno. Se o mesmo e-mail estiver em mais de um filho, o responsável vê todos.
                </p>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ── MODAL EDITAR ALUNO ── */}
      {editing && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 modal-backdrop"
          {...backdropProps(() => setEditing(null))}>
          <div className="w-full max-w-2xl rounded-3xl p-6 space-y-4 overflow-y-auto"
            style={{ background: "#0d1a3a", border: "1px solid rgba(240,192,64,0.2)", maxHeight: "90vh" }}>
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold text-white" style={{ fontFamily: "'Space Grotesk',sans-serif" }}>✏️ Editar aluno</h2>
              <button onClick={() => setEditing(null)}
                className="w-8 h-8 rounded-xl flex items-center justify-center"
                style={{ background: "rgba(255,255,255,0.08)", color: "rgba(255,255,255,0.5)" }}>✕</button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Field label="Nome *" value={editForm.name} onChange={v => setEditForm(p => ({ ...p, name: v }))} />
              <Field label="E-mail" type="email" value={editForm.email} onChange={v => setEditForm(p => ({ ...p, email: v }))} />
              <Field label="WhatsApp" value={editForm.whatsapp} onChange={v => setEditForm(p => ({ ...p, whatsapp: v }))} />
              <Field label="Data de nascimento" type="date" value={editForm.birth_date} onChange={v => setEditForm(p => ({ ...p, birth_date: v }))} />
              <Field label="Matrícula interna" value={editForm.internal_enrollment} onChange={v => setEditForm(p => ({ ...p, internal_enrollment: v }))} />
              <Field label="CPF" placeholder="000.000.000-00" value={editForm.cpf} onChange={v => setEditForm(p => ({ ...p, cpf: formatCpf(v) }))} />
              <Field label="RG" value={editForm.rg} onChange={v => setEditForm(p => ({ ...p, rg: v }))} />
              <Field label="Matrícula SERE" value={editForm.sere_enrollment} onChange={v => setEditForm(p => ({ ...p, sere_enrollment: v }))} />
              <Field label="E-mail pessoal do aluno" type="email" value={editForm.student_email} onChange={v => setEditForm(p => ({ ...p, student_email: v }))} />
              <Field label="WhatsApp do aluno" value={editForm.student_whatsapp} onChange={v => setEditForm(p => ({ ...p, student_whatsapp: v }))} />
            </div>
            <p className="text-xs font-semibold pt-1" style={{ color: "rgba(255,255,255,0.5)" }}>🏠 Endereço</p>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <Field label="Logradouro" value={editForm.address} onChange={v => setEditForm(p => ({ ...p, address: v }))} />
              <Field label="Número" value={editForm.address_number} onChange={v => setEditForm(p => ({ ...p, address_number: v }))} />
              <Field label="Complemento" value={editForm.address_complement} onChange={v => setEditForm(p => ({ ...p, address_complement: v }))} />
              <Field label="Bairro" value={editForm.neighborhood} onChange={v => setEditForm(p => ({ ...p, neighborhood: v }))} />
              <Field label="Cidade" value={editForm.city} onChange={v => setEditForm(p => ({ ...p, city: v }))} />
              <div className="grid grid-cols-[4.5rem_1fr] gap-3">
                <div>
                  <label className="text-xs font-semibold mb-1.5 block" style={{ color: "rgba(255,255,255,0.5)" }}>UF</label>
                  <select aria-label="UF" value={editForm.state} onChange={e => setEditForm(p => ({ ...p, state: e.target.value }))}
                    className="w-full px-3 py-2.5 rounded-xl text-sm text-white outline-none"
                    style={{ background: "rgba(255,255,255,0.07)", border: "1px solid rgba(255,255,255,0.1)" }}>
                    <option value="" style={{ background: "#0a1638" }}>—</option>
                    {BRA_STATES.map(s => <option key={s} value={s} style={{ background: "#0a1638" }}>{s}</option>)}
                  </select>
                </div>
                <Field label="CEP" value={editForm.zip_code} onChange={v => setEditForm(p => ({ ...p, zip_code: v }))} />
              </div>
            </div>
            <p className="text-xs font-semibold pt-1" style={{ color: "rgba(255,255,255,0.5)" }}>👩 Mãe</p>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <Field label="Nome" value={editForm.mother_name} onChange={v => setEditForm(p => ({ ...p, mother_name: v }))} />
              <Field label="E-mail" type="email" value={editForm.mother_email} onChange={v => setEditForm(p => ({ ...p, mother_email: v }))} />
              <Field label="WhatsApp" value={editForm.mother_whatsapp} onChange={v => setEditForm(p => ({ ...p, mother_whatsapp: v }))} />
            </div>
            <p className="text-xs font-semibold pt-1" style={{ color: "rgba(255,255,255,0.5)" }}>👨 Pai</p>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <Field label="Nome" value={editForm.father_name} onChange={v => setEditForm(p => ({ ...p, father_name: v }))} />
              <Field label="E-mail" type="email" value={editForm.father_email} onChange={v => setEditForm(p => ({ ...p, father_email: v }))} />
              <Field label="WhatsApp" value={editForm.father_whatsapp} onChange={v => setEditForm(p => ({ ...p, father_whatsapp: v }))} />
            </div>
            <p className="text-xs" style={{ color: "rgba(255,255,255,0.3)" }}>
              O e-mail da mãe ou do pai é o que liga o acesso dos responsáveis a este aluno.
              Se você trocar, a conta do responsável passa a usar o e-mail novo.
            </p>
            {guardianAsk && (
              <div role="alert" className="rounded-2xl px-4 py-3 space-y-3"
                style={{ background: "rgba(251,191,36,0.08)", border: "1px solid rgba(251,191,36,0.3)" }}>
                <p className="text-sm font-semibold" style={{ color: "#fbbf24" }}>Acesso do responsável</p>
                <p className="text-sm whitespace-pre-line" style={{ color: "rgba(255,255,255,0.75)" }}>{guardianAsk.message}</p>
                <div className="flex flex-wrap gap-2">
                  {guardianAsk.canAll && (
                    <button onClick={() => handleSaveEdit("all")} disabled={editSaving}
                      className="px-4 py-2 rounded-xl text-xs font-bold disabled:opacity-50"
                      style={{ background: "rgba(240,192,64,0.18)", color: "#f0c040" }}>Trocar em todos os filhos</button>
                  )}
                  <button onClick={() => handleSaveEdit("only")} disabled={editSaving}
                    className="px-4 py-2 rounded-xl text-xs font-semibold disabled:opacity-50"
                    style={{ background: "rgba(255,255,255,0.08)", color: "rgba(255,255,255,0.75)" }}>
                    {guardianAsk.canAll ? "Trocar só neste aluno" : "Salvar mesmo assim"}
                  </button>
                  <button onClick={() => setGuardianAsk(null)} disabled={editSaving}
                    className="px-4 py-2 rounded-xl text-xs font-semibold disabled:opacity-50"
                    style={{ background: "rgba(255,255,255,0.05)", color: "rgba(255,255,255,0.5)" }}>Voltar e corrigir</button>
                </div>
              </div>
            )}
            <div className="flex gap-3 pt-1">
              <button onClick={() => setEditing(null)}
                className="flex-1 py-3 rounded-2xl font-semibold text-sm"
                style={{ background: "rgba(255,255,255,0.06)", color: "rgba(255,255,255,0.5)" }}>
                Cancelar
              </button>
              <button onClick={() => handleSaveEdit()} disabled={!editForm.name.trim() || editSaving || !!guardianAsk}
                className="flex-1 py-3 rounded-2xl font-bold text-sm disabled:opacity-50"
                style={{ background: "linear-gradient(135deg,#f0c040,#eab308)", color: "#0a1638", fontFamily: "'Space Grotesk',sans-serif" }}>
                {editSaving ? "Salvando…" : "Salvar"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── MODAL MATRÍCULA ─────────────────────────────────────── */}
      {showModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 modal-backdrop"
          {...backdropProps(() => setShowModal(false))}>
          <div className="w-full max-w-2xl rounded-3xl flex flex-col"
            style={{ background: "#0d1a3a", border: "1px solid rgba(240,192,64,0.2)", maxHeight: "90vh" }}>

            {/* Modal header */}
            <div className="flex items-center justify-between px-6 pt-6 pb-4 shrink-0">
              <div>
                <h2 className="text-lg font-bold text-white" style={{ fontFamily: "'Space Grotesk',sans-serif" }}>
                  Matrícula de Aluno
                </h2>
                <p className="text-xs mt-0.5" style={{ color: "rgba(255,255,255,0.35)" }}>
                  A senha será gerada automaticamente pelo CPF
                </p>
              </div>
              <button onClick={() => setShowModal(false)}
                className="w-8 h-8 rounded-xl flex items-center justify-center"
                style={{ background: "rgba(255,255,255,0.08)", color: "rgba(255,255,255,0.5)" }}>✕</button>
            </div>

            {/* Tabs de seção */}
            <div className="flex gap-1 px-6 pb-4 overflow-x-auto shrink-0">
              {SECTIONS.slice(0, 6).map((s, i) => (
                <button key={i} onClick={() => activeSection < 6 && setActiveSection(i)}
                  className="px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0"
                  style={{
                    background: activeSection === i ? "rgba(240,192,64,0.15)" : "rgba(255,255,255,0.05)",
                    color: activeSection === i ? "#f0c040" : "rgba(255,255,255,0.4)",
                    border: `1px solid ${activeSection === i ? "rgba(240,192,64,0.35)" : "rgba(255,255,255,0.07)"}`,
                  }}>
                  {s}
                </button>
              ))}
            </div>

            {/* Scrollable body */}
            <div className="overflow-y-auto flex-1 px-6 pb-2">

              {/* SEÇÃO 0: Dados de Acesso */}
              {activeSection === 0 && (
                <div className="space-y-3">
                  <p className="text-xs font-bold" style={{ color: "rgba(255,255,255,0.35)" }}>DADOS DE ACESSO *obrigatórios</p>
                  <Field label="Nome completo *" placeholder="Ex: Alice Fernandes"
                    value={form.name} onChange={v => f("name", v)} />
                  <Field label="E-mail *" placeholder="aluno@escola.edu.br" type="email"
                    value={form.email} onChange={v => f("email", v)} />
                  <div className="grid grid-cols-2 gap-3">
                    <Field label="CPF *" placeholder="000.000.000-00"
                      value={form.cpf} onChange={v => f("cpf", formatCpf(v))} />
                    <Field label="WhatsApp" placeholder="(41) 99999-0000"
                      value={form.whatsapp} onChange={v => f("whatsapp", v)} />
                  </div>
                  <div className="rounded-xl px-4 py-3 text-xs"
                    style={{ background: "rgba(240,192,64,0.08)", border: "1px solid rgba(240,192,64,0.2)", color: "#f0c040" }}>
                    🔑 Senha gerada: <strong>ALU{String(new Date().getFullYear()).slice(-2)}XXX@{form.cpf.replace(/\D/g,"").substring(0,3) || "???"}</strong>
                    <br /><span style={{ color: "rgba(255,255,255,0.35)" }}>Formato: Código@3primeirosDigitosCPF · vale só para o primeiro acesso, quando o aluno cria uma senha própria</span>
                  </div>
                </div>
              )}

              {/* SEÇÃO 1: Dados Pessoais */}
              {activeSection === 1 && (
                <div className="space-y-3">
                  <p className="text-xs font-bold" style={{ color: "rgba(255,255,255,0.35)" }}>DADOS PESSOAIS</p>
                  <div className="grid grid-cols-2 gap-3">
                    <Field label="RG" placeholder="00.000.000-0"
                      value={form.rg} onChange={v => f("rg", v)} />
                    <Field label="Data de Nascimento" type="date"
                      value={form.birth_date} onChange={v => f("birth_date", v)} />
                  </div>
                  <Field label="E-mail pessoal do aluno" placeholder="alice@gmail.com" type="email"
                    value={form.student_email} onChange={v => f("student_email", v)} />
                  <Field label="WhatsApp do aluno" placeholder="(41) 99999-0000"
                    value={form.student_whatsapp} onChange={v => f("student_whatsapp", v)} />
                </div>
              )}

              {/* SEÇÃO 2: Endereço */}
              {activeSection === 2 && (
                <div className="space-y-3">
                  <p className="text-xs font-bold" style={{ color: "rgba(255,255,255,0.35)" }}>ENDEREÇO</p>
                  <Field label="Logradouro" placeholder="Rua, Av., Alameda…"
                    value={form.address} onChange={v => f("address", v)} />
                  <div className="grid grid-cols-3 gap-3">
                    <Field label="Número"
                      value={form.address_number} onChange={v => f("address_number", v)} />
                    <div className="col-span-2">
                      <Field label="Complemento" placeholder="Apto, Bloco…"
                        value={form.address_complement} onChange={v => f("address_complement", v)} />
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <Field label="Bairro"
                      value={form.neighborhood} onChange={v => f("neighborhood", v)} />
                    <Field label="CEP" placeholder="00000-000"
                      value={form.zip_code} onChange={v => f("zip_code", v)} />
                  </div>
                  <div className="grid grid-cols-3 gap-3">
                    <div className="col-span-2">
                      <Field label="Cidade"
                        value={form.city} onChange={v => f("city", v)} />
                    </div>
                    <div>
                      <label className="text-xs font-semibold mb-1.5 block" style={{ color: "rgba(255,255,255,0.5)" }}>UF</label>
                      <select value={form.state} onChange={e => f("state", e.target.value)}
                        className="w-full px-3 py-2.5 rounded-xl text-sm text-white outline-none"
                        style={{ background: "rgba(255,255,255,0.07)", border: "1px solid rgba(255,255,255,0.1)" }}>
                        <option value="" style={{ background: "#0a1638" }}>—</option>
                        {BRA_STATES.map(s => <option key={s} value={s} style={{ background: "#0a1638" }}>{s}</option>)}
                      </select>
                    </div>
                  </div>
                </div>
              )}

              {/* SEÇÃO 3: Matrícula Escolar */}
              {activeSection === 3 && (
                <div className="space-y-4">
                  <p className="text-xs font-bold" style={{ color: "rgba(255,255,255,0.35)" }}>MATRÍCULA ESCOLAR</p>
                  <div className="grid grid-cols-2 gap-3">
                    <Field label="Matrícula Interna" placeholder="2025001"
                      value={form.internal_enrollment} onChange={v => f("internal_enrollment", v)} />
                    <Field label="Matrícula SERE" placeholder="SERE00001"
                      value={form.sere_enrollment} onChange={v => f("sere_enrollment", v)} />
                  </div>

                  {/* Seleção de Ano/Série */}
                  <div>
                    <label className="text-xs font-semibold mb-2 block" style={{ color: "rgba(255,255,255,0.5)" }}>
                      Ano / Série <span style={{ color: "rgba(255,255,255,0.3)" }}>(opcional)</span>
                    </label>
                    <div className="flex flex-wrap gap-2">
                      {gradeNames.map(g => (
                        <button key={g} type="button"
                          onClick={() => { setGradeFilter(g); f("class_id", ""); }}
                          className="px-3 py-2 rounded-xl text-xs font-semibold"
                          style={{
                            background: gradeFilter === g ? "rgba(240,192,64,0.15)" : "rgba(255,255,255,0.06)",
                            color: gradeFilter === g ? "#f0c040" : "rgba(255,255,255,0.5)",
                            border: `1px solid ${gradeFilter === g ? "rgba(240,192,64,0.4)" : "rgba(255,255,255,0.1)"}`,
                          }}>
                          {g}
                        </button>
                      ))}
                      {gradeFilter && (
                        <button type="button" onClick={() => { setGradeFilter(""); f("class_id", ""); }}
                          className="px-3 py-2 rounded-xl text-xs font-semibold"
                          style={{ background: "rgba(248,113,113,0.08)", color: "#f87171", border: "1px solid rgba(248,113,113,0.2)" }}>
                          ✕ Limpar
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Seleção de Turma (aparece após escolher o ano) */}
                  {gradeFilter && (
                    <div>
                      <label className="text-xs font-semibold mb-2 block" style={{ color: "rgba(255,255,255,0.5)" }}>
                        Turma em <span style={{ color: "#f0c040" }}>{gradeFilter}</span>
                      </label>
                      {turmasByGrade.length === 0 ? (
                        <p className="text-xs" style={{ color: "rgba(255,255,255,0.35)" }}>Nenhuma turma cadastrada para este ano.</p>
                      ) : (
                        <div className="flex flex-wrap gap-2">
                          {turmasByGrade.map(t => {
                            const turmaName = t.full_name.split(" | ")[1]?.trim() ?? t.full_name;
                            const sel = form.class_id === t.id;
                            return (
                              <button key={t.id} type="button" onClick={() => f("class_id", t.id)}
                                className="px-4 py-2.5 rounded-xl text-sm font-semibold"
                                style={{
                                  background: sel ? "rgba(96,165,250,0.18)" : "rgba(255,255,255,0.06)",
                                  color: sel ? "#60a5fa" : "rgba(255,255,255,0.55)",
                                  border: `1px solid ${sel ? "rgba(96,165,250,0.4)" : "rgba(255,255,255,0.1)"}`,
                                }}>
                                🚀 {turmaName} · {shiftLabel(t.shift)}
                                {sel && <span className="ml-1.5">✓</span>}
                              </button>
                            );
                          })}
                        </div>
                      )}
                      {form.class_id && (
                        <p className="text-xs mt-2" style={{ color: "#60a5fa" }}>
                          ✓ {(turmas ?? []).filter(t => t.id === form.class_id).map(turmaLabel)[0]}
                        </p>
                      )}
                    </div>
                  )}

                  {!gradeFilter && form.class_id && (
                    <p className="text-xs" style={{ color: "#60a5fa" }}>
                      ✓ Turma selecionada: {(turmas ?? []).filter(t => t.id === form.class_id).map(turmaLabel)[0]}
                    </p>
                  )}
                </div>
              )}

              {/* SEÇÃO 4: Mãe */}
              {activeSection === 4 && (
                <div className="space-y-3">
                  <p className="text-xs font-bold" style={{ color: "rgba(255,255,255,0.35)" }}>RESPONSÁVEL — MÃE / GUARDIÃ</p>
                  <Field label="Nome completo da mãe" placeholder="Maria da Silva"
                    value={form.mother_name} onChange={v => f("mother_name", v)} />
                  <Field label="E-mail da mãe" placeholder="mae@gmail.com" type="email"
                    value={form.mother_email} onChange={v => f("mother_email", v)} />
                  <Field label="WhatsApp da mãe" placeholder="(41) 99999-0000"
                    value={form.mother_whatsapp} onChange={v => f("mother_whatsapp", v)} />
                  <div className="rounded-xl px-4 py-3 text-xs"
                    style={{ background: "rgba(96,165,250,0.08)", border: "1px solid rgba(96,165,250,0.2)", color: "#60a5fa" }}>
                    💡 O e-mail da mãe será vinculado ao perfil de pais no sistema para acesso ao aplicativo.
                  </div>
                </div>
              )}

              {/* SEÇÃO 5: Pai */}
              {activeSection === 5 && (
                <div className="space-y-3">
                  <p className="text-xs font-bold" style={{ color: "rgba(255,255,255,0.35)" }}>RESPONSÁVEL — PAI / GUARDIÃO</p>
                  <Field label="Nome completo do pai" placeholder="João da Silva"
                    value={form.father_name} onChange={v => f("father_name", v)} />
                  <Field label="E-mail do pai" placeholder="pai@gmail.com" type="email"
                    value={form.father_email} onChange={v => f("father_email", v)} />
                  <Field label="WhatsApp do pai" placeholder="(41) 99999-0000"
                    value={form.father_whatsapp} onChange={v => f("father_whatsapp", v)} />
                </div>
              )}

              {/* SEÇÃO 6: Vincular à Turma (opcional, pós-matrícula) */}
              {activeSection === 6 && (
                <div className="space-y-4">
                  <div className="rounded-2xl px-4 py-3"
                    style={{ background: "rgba(52,211,153,0.08)", border: "1px solid rgba(52,211,153,0.25)" }}>
                    <p className="text-sm font-bold text-white">✅ {newAlunoName} matriculado(a) com sucesso!</p>
                    <p className="text-xs mt-0.5" style={{ color: "rgba(255,255,255,0.45)" }}>
                      Deseja vincular agora a uma turma? (opcional)
                    </p>
                  </div>

                  {/* Selecionar Ano/Série */}
                  <div>
                    <p className="text-xs font-semibold mb-2" style={{ color: "rgba(255,255,255,0.5)" }}>1. Selecione o Ano / Série:</p>
                    <div className="flex flex-wrap gap-2">
                      {gradeNames.map(g => (
                        <button key={g} type="button" onClick={() => setGradeFilter(g)}
                          className="px-3 py-2 rounded-xl text-xs font-semibold"
                          style={{
                            background: gradeFilter === g ? "rgba(240,192,64,0.15)" : "rgba(255,255,255,0.06)",
                            color: gradeFilter === g ? "#f0c040" : "rgba(255,255,255,0.5)",
                            border: `1px solid ${gradeFilter === g ? "rgba(240,192,64,0.4)" : "rgba(255,255,255,0.1)"}`,
                          }}>
                          {g}
                        </button>
                      ))}
                      {gradeNames.length === 0 && turmasError && <LoadError compact what="as turmas" error={turmasError} onRetry={retryTurmas} />}
                      {gradeNames.length === 0 && !turmasError && (
                        <p className="text-xs" style={{ color: "rgba(255,255,255,0.35)" }}>Nenhuma turma cadastrada ainda.</p>
                      )}
                    </div>
                  </div>

                  {/* Selecionar Turma */}
                  {gradeFilter && (
                    <div>
                      <p className="text-xs font-semibold mb-2" style={{ color: "rgba(255,255,255,0.5)" }}>
                        2. Selecione a turma em <span style={{ color: "#f0c040" }}>{gradeFilter}</span>:
                      </p>
                      <div className="flex flex-wrap gap-2">
                        {turmasByGrade.map(t => {
                          const turmaName = t.full_name.split(" | ")[1]?.trim() ?? t.full_name;
                          return (
                            <button key={t.id} type="button"
                              onClick={() => handleLinkClass(t.id)}
                              disabled={linkingClass}
                              className="px-4 py-2.5 rounded-xl text-sm font-semibold disabled:opacity-50"
                              style={{ background: "rgba(96,165,250,0.12)", color: "#60a5fa", border: "1px solid rgba(96,165,250,0.3)" }}>
                              {linkingClass ? "…" : `🚀 ${turmaName} · ${shiftLabel(t.shift)}`}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Footer */}
            <div className="px-6 py-4 flex items-center justify-between gap-3 shrink-0"
              style={{ borderTop: "1px solid rgba(255,255,255,0.07)" }}>
              <div className="flex gap-1.5">
                {SECTIONS.slice(0, 6).map((_, i) => (
                  <button key={i} onClick={() => activeSection < 6 && setActiveSection(i)}
                    className="w-2 h-2 rounded-full transition-all"
                    style={{ background: activeSection === i ? "#f0c040" : "rgba(255,255,255,0.2)" }} />
                ))}
              </div>
              <div className="flex gap-3">
                {activeSection > 0 && activeSection < 6 && (
                  <button onClick={() => setActiveSection(s => s - 1)}
                    className="px-4 py-2.5 rounded-xl text-sm font-semibold"
                    style={{ background: "rgba(255,255,255,0.07)", color: "rgba(255,255,255,0.5)" }}>
                    ← Anterior
                  </button>
                )}
                {activeSection === 6 ? (
                  <button onClick={skipLinkClass} disabled={linkingClass}
                    className="px-6 py-2.5 rounded-xl font-semibold text-sm disabled:opacity-50"
                    style={{ background: "rgba(255,255,255,0.07)", color: "rgba(255,255,255,0.5)" }}>
                    Pular — vincular depois
                  </button>
                ) : activeSection < 5 ? (
                  <button onClick={() => setActiveSection(s => s + 1)}
                    className="px-5 py-2.5 rounded-xl text-sm font-bold"
                    style={{ background: "rgba(240,192,64,0.15)", color: "#f0c040", border: "1px solid rgba(240,192,64,0.3)" }}>
                    Próximo →
                  </button>
                ) : (
                  <button onClick={handleSave}
                    disabled={!form.name.trim() || !form.email.trim() || !form.cpf.trim() || saving}
                    className="px-6 py-2.5 rounded-xl font-bold text-sm disabled:opacity-50"
                    style={{ background: "linear-gradient(135deg,#f0c040,#eab308)", color: "#0a1638" }}>
                    {saving ? "Matriculando…" : "✅ Concluir Matrícula"}
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ── Componente de campo reutilizável ───────────────────────────
function Field({
  label, placeholder = "", value, onChange, type = "text",
}: {
  label: string; placeholder?: string; value: string;
  onChange: (v: string) => void; type?: string;
}) {
  return (
    <div>
      <label className="text-xs font-semibold mb-1.5 block" style={{ color: "rgba(255,255,255,0.5)" }}>
        {label}
      </label>
      <input type={type} value={value} onChange={e => onChange(e.target.value)}
        placeholder={placeholder}
        className="w-full px-4 py-2.5 rounded-xl text-sm text-white placeholder-white/30 outline-none"
        style={{ background: "rgba(255,255,255,0.07)", border: "1px solid rgba(255,255,255,0.1)" }}
      />
    </div>
  );
}
