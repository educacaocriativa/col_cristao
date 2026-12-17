"use client";

import "./pei.css";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ApiError, peiApi } from "../../../_lib/api";
import { notify } from "../../../_lib/notify";
import { useStoredUser } from "../../../_lib/useStoredUser";
import {
  ACESSO_META, ADAPTACOES_ACESSO, ADAPTACOES_SIGNIFICATIVAS, APOIO_OPTS, AREAS, CIC_STATUS, CONDITION_OTHER_MAX,
  DIAG_OPTS, ETAPAS, ETAPA_LABEL, FUNCOES, NIVEIS, OTHER_CONDITIONS, PRAZO_OPTS, REV_OPTS, SIGNIF_META, SIT_OPTS,
  STATUS_META, conditionList, fmtDate, formatOtherConditions, hasOther, initials, parseOtherConditions,
  readDraft, removeDraft, toggleCondition, writeDraft,
  type AdaptacaoAcesso, type AdaptacaoSignificativa, type AvaliacaoArea, type Ciclo, type Etapa,
  type EquipeMembro, type NivelApoio, type Objetivo, type PeiData, type PeiDetail, type PeiStatus, type Prazo,
  type RevisaoPeriodo, type Situacao,
} from "../../../_lib/pei";
import { buildBody, buildForm, mergeForms, splitLines, type Form } from "./peiForm";

type Base = { at: string | null; form: Form };
type Conflito = { pei: PeiData; base: Form; campos: ReturnType<typeof mergeForms>["both"] } | { pei: null };
type Rascunho = { form: Form; base: Base | null };
type Patch = (p: Partial<Form>) => void;

const MESES = ["Jan", "Fev", "Mar", "Abr", "Mai", "Jun", "Jul", "Ago", "Set", "Out", "Nov", "Dez"];

function statusFromForm(form: Form): PeiStatus {
  const temObjetivo = form.objetivos.some((o) => o.texto.trim() !== "");
  if (!temObjetivo || !form.vigencia_inicio) return "elaboracao";
  const d = new Date();
  const hoje = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  if (form.proxima_revisao && form.proxima_revisao < hoje) return "revisao";
  return "vigente";
}

/** Editor de PEI — assistente de 6 etapas, igual ao SuperPro. */
export default function PeiEditor({ studentId, basePath }: { studentId: string; basePath: string }) {
  const router = useRouter();
  const { user } = useStoredUser();
  const userId = user?.id ?? null;
  const canDelete = user?.role === "admin" || user?.role === "super_admin";

  const [detail, setDetail] = useState<PeiDetail | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [form, setForm] = useState<Form | null>(null);
  const [atual, setAtual] = useState(0);
  const [saving, setSaving] = useState(false);
  const [savedAt, setSavedAt] = useState<Date | null>(null);
  // Proteção contra perda (como no SuperPro): alteração marca "dirty"; o editor
  // salva sozinho 5 s depois, guarda rascunho nesta aba e avisa ao fechar.
  const [dirty, setDirty] = useState(false);
  const [erroAuto, setErroAuto] = useState<string | null>(null);
  const versaoRef = useRef(0);
  // Versão salva de onde a tela partiu: se outra pessoa salvar depois dela, o servidor avisa.
  const baseRef = useRef<Base | null>(null);
  const formRef = useRef<Form | null>(null);
  useEffect(() => { formRef.current = form; }, [form]);
  /** Os dois mudaram o mesmo campo, ou o PEI foi apagado: a pessoa escolhe antes de salvar. */
  const [conflito, setConflito] = useState<Conflito | null>(null);
  const topRef = useRef<HTMLDivElement | null>(null);

  /** Junta o que está na tela com a versão salva por outra pessoa. */
  const juntar = useCallback((mine: Form, base: Form, pei: PeiData | null) => {
    if (!pei) { setForm(mine); setDirty(true); setConflito({ pei: null }); return; }
    const theirs = buildForm(pei);
    const r = mergeForms(base, mine, theirs);
    if (r.both.length) { setForm(mine); setDirty(true); setConflito({ pei, base, campos: r.both }); return; }
    baseRef.current = { at: pei.updated_at, form: theirs };
    versaoRef.current += 1;
    setForm(r.keepMine);
    setDirty(r.changed);
    if (!r.changed) { removeDraft(studentId); return; }
    notify(`${pei.updated_by_name ?? "Outra pessoa"} também alterou este PEI. Juntamos as duas versões.`, "info");
  }, [studentId]);

  function resolver(escolha: "minha" | "outra") {
    if (!conflito || !form) return;
    setConflito(null);
    versaoRef.current += 1;
    if (conflito.pei) {
      const theirs = buildForm(conflito.pei);
      const r = mergeForms(conflito.base, form, theirs);
      baseRef.current = { at: conflito.pei.updated_at, form: theirs };
      setForm(escolha === "minha" ? r.keepMine : r.keepTheirs);
      setDirty(true);
    } else if (escolha === "minha") {
      baseRef.current = { at: null, form: buildForm(null) };
      setForm({ ...form });
      setDirty(true);
    } else {
      removeDraft(studentId);
      setDirty(false);
      router.push(basePath);
    }
  }

  useEffect(() => {
    if (!userId) return;
    let alive = true;
    peiApi.get(studentId)
      .then((d) => {
        if (!alive) return;
        setDetail(d);
        setLoadError(null);
        const atual = buildForm(d.pei);
        const at = d.pei?.updated_at ?? null;
        baseRef.current = { at, form: atual };
        setConflito(null);
        // Rascunho desta aba = trabalho não salvo: recupera.
        const draft = readDraft<Rascunho>(studentId, userId)?.form;
        if (!draft?.form || !draft.base) { setForm(atual); return; }
        notify("Recuperamos alterações do PEI que não tinham sido salvas.", "info");
        if (draft.base.at === at) { setForm(draft.form); setDirty(true); }
        else juntar(draft.form, draft.base.form, d.pei); // alguém salvou depois do rascunho
      })
      .catch((e) => { if (alive) setLoadError(e instanceof Error ? e.message : "Não foi possível carregar o PEI."); });
    return () => { alive = false; };
  }, [studentId, userId, reload, juntar]);

  const patch = useCallback<Patch>((p) => {
    versaoRef.current += 1;
    setDirty(true);
    setErroAuto(null);
    setForm((f) => (f ? { ...f, ...p } : f));
  }, []);

  // Rascunho a cada alteração.
  useEffect(() => {
    if (dirty && form && userId) writeDraft<Rascunho>(studentId, userId, { form, base: baseRef.current });
  }, [dirty, form, detail, studentId, userId]);

  // Aviso do navegador ao fechar/recarregar com alteração não salva.
  useEffect(() => {
    if (!dirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ""; };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [dirty]);

  const outrosSemDescricao = !!form && hasOther(form.condition, form.extra_conditions) && !form.condition_other.trim();

  const salvar = useCallback(async (opts?: { auto?: boolean }): Promise<boolean> => {
    if (!form) return false;
    const auto = opts?.auto === true;
    if (hasOther(form.condition, form.extra_conditions) && !form.condition_other.trim()) {
      if (!auto) {
        notify('Selecione uma opção em "Outros" ou descreva a condição conforme o laudo.', "error");
        setAtual(0);
      }
      return false;
    }
    if (conflito) {
      if (!auto) notify("Antes de salvar, escolha no aviso acima qual versão usar.", "error");
      return false;
    }
    const versaoSalva = versaoRef.current;
    setSaving(true);
    try {
      const d = await peiApi.save(studentId, { ...buildBody(form), base: baseRef.current?.at ?? null });
      baseRef.current = { at: d.pei?.updated_at ?? null, form: buildForm(d.pei) };
      setDetail(d);
      setSavedAt(new Date());
      setErroAuto(null);
      // Só limpa o "não salvo" (e o rascunho) se nada mudou enquanto salvava.
      if (versaoRef.current === versaoSalva) {
        setDirty(false);
        removeDraft(studentId);
      }
      if (!auto) notify("PEI salvo.", "success");
      return true;
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Não foi possível salvar o PEI.";
      if (msg === "DEMO_READONLY") { setDirty(false); return false; }
      if (e instanceof ApiError && e.code === "PEI_CHANGED" && baseRef.current) {
        juntar(formRef.current ?? form, baseRef.current.form, (e.data.current ?? null) as PeiData | null);
        return false;
      }
      setErroAuto(msg);
      if (!auto) notify(msg, "error");
      return false;
    } finally {
      setSaving(false);
    }
  }, [form, studentId, conflito, juntar]);

  // Salvamento automático: 5 s depois da última alteração.
  useEffect(() => {
    if (!dirty || saving || erroAuto || outrosSemDescricao || conflito) return;
    const t = window.setTimeout(() => void salvar({ auto: true }), 5000);
    return () => window.clearTimeout(t);
  }, [dirty, saving, erroAuto, outrosSemDescricao, conflito, form, salvar]);

  async function imprimir() {
    // Abre a aba já (o navegador bloqueia janela aberta depois de esperar o servidor).
    const w = window.open("", "_blank");
    if (dirty) {
      const ok = await salvar();
      if (!ok) { w?.close(); return; }
    }
    if (w) w.location.href = `/pei-imprimir/${studentId}`;
  }

  async function apagar() {
    if (!detail?.pei) return;
    if (!window.confirm(`Apagar o PEI de ${detail.student.name}? Esta ação não pode ser desfeita.`)) return;
    try {
      await peiApi.delete(studentId);
      removeDraft(studentId);
      setDirty(false);
      notify("PEI apagado.", "success");
      router.push(basePath);
    } catch (e) {
      if (e instanceof Error && e.message === "DEMO_READONLY") return;
      notify(e instanceof Error ? e.message : "Não foi possível apagar o PEI.", "error");
    }
  }

  const ir = (i: number) => {
    setAtual(Math.max(0, Math.min(ETAPAS.length - 1, i)));
    topRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const totalObj = form?.objetivos.length ?? 0;
  const alcancados = form?.objetivos.filter((o) => o.situacao === "alcancado").length ?? 0;
  const pctAlc = totalObj ? Math.round((alcancados / totalObj) * 100) : 0;

  const pctPreenchido = useMemo(() => {
    if (!form) return 0;
    const checks = [
      form.condition !== "typical" || form.extra_conditions.length > 0,
      form.vigencia_inicio !== "",
      form.historico.trim() !== "",
      form.avaliacao_areas.some((a) => a.nivel || a.descricao.trim()),
      splitLines(form.potencias).length > 0,
      splitLines(form.barreiras).length > 0,
      form.objetivos.length > 0,
      form.adaptacoes_acesso.length + form.adaptacoes_significativas.length > 0,
      form.criterios_avaliacao.trim() !== "",
      form.recursos_assistivos.trim() !== "" || form.estrategias_sala.trim() !== "" || form.orientacoes_familia.trim() !== "",
      form.equipe.length > 0,
      form.ciclos.length > 0,
    ];
    return Math.round((checks.filter(Boolean).length / checks.length) * 100);
  }, [form]);

  const stepOk = useMemo<Record<Etapa, boolean>>(() => {
    if (!form) return { ident: false, aval: false, obj: false, adap: false, equipe: false, acomp: false };
    return {
      ident: form.vigencia_inicio !== "",
      aval: form.avaliacao_areas.some((a) => a.nivel != null) || splitLines(form.potencias).length > 0 || splitLines(form.barreiras).length > 0,
      obj: form.objetivos.length > 0,
      adap: form.adaptacoes_acesso.length + form.adaptacoes_significativas.length > 0 || form.criterios_avaliacao.trim() !== "",
      equipe: form.equipe.length > 0 || !!(form.recursos_assistivos.trim() || form.estrategias_sala.trim() || form.orientacoes_familia.trim()),
      acomp: form.ciclos.length > 0 || form.equipe.some((m) => m.assinado),
    };
  }, [form]);

  const status: PeiStatus = form ? statusFromForm(form) : "elaboracao";
  const st = detail?.pei || dirty ? STATUS_META[status] : STATUS_META.sempei;

  if (loadError) {
    return (
      <div className="pei-root">
        <div className="pei-state">
          <div className="ic">⚠️</div>
          <h2>{/não encontrad/i.test(loadError) ? "Estudante não encontrado" : "Não foi possível carregar"}</h2>
          <p>{/não encontrad/i.test(loadError) ? "Este estudante não existe ou não está entre os seus. Volte à lista de PEIs." : loadError}</p>
          <div style={{ display: "flex", gap: 8, justifyContent: "center" }}>
            <Link href={basePath} className="pei-btn">← Voltar aos PEIs</Link>
            {!/não encontrad/i.test(loadError) && (
              <button type="button" className="pei-btn pei-btn-primary" onClick={() => { setLoadError(null); setReload((n) => n + 1); }}>Tentar de novo</button>
            )}
          </div>
        </div>
      </div>
    );
  }

  if (!detail || !form) {
    return <div className="pei-root"><div className="pei-skel" /><div className="pei-skel" style={{ height: 240 }} /></div>;
  }

  const etapa = ETAPAS[atual];

  return (
    <div className="pei-root">
      <div ref={topRef} />
      <div className="pei-toprow">
        <div>
          <div className="pei-crumb"><Link href={basePath}>PEI</Link> / {detail.student.name}</div>
          <div className="pei-head" style={{ display: "flex", alignItems: "center", gap: 10, marginTop: 4 }}>
            <h1>{detail.student.name}</h1>
            <span className="pei-st" style={{ color: st.color }}><span className="dot" style={{ background: st.color }} /> {st.label}</span>
          </div>
        </div>
        <div className="pei-savebar">
          {erroAuto ? (
            <span className="pei-saved err" title={erroAuto}>⚠️ Não salvo: {erroAuto}</span>
          ) : conflito ? (
            <span className="pei-saved err">⚠️ Não salvo: escolha a versão abaixo</span>
          ) : dirty && outrosSemDescricao ? (
            <span className="pei-saved err">⚠️ Selecione uma opção em &quot;Outros&quot; ou preencha a descrição para salvar</span>
          ) : saving ? (
            <span className="pei-saved">Salvando…</span>
          ) : dirty ? (
            <span className="pei-saved">✏️ Alterações ainda não salvas</span>
          ) : savedAt ? (
            <span className="pei-saved">✓ Salvo · {savedAt.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}</span>
          ) : detail.pei ? (
            <span className="pei-saved">Atualizado em {fmtDate(detail.pei.updated_at)}{detail.pei.updated_by_name ? ` por ${detail.pei.updated_by_name}` : ""}</span>
          ) : null}
          {canDelete && detail.pei && (
            <button type="button" className="pei-btn pei-btn-danger" onClick={apagar}>Apagar</button>
          )}
          <button type="button" className="pei-btn" onClick={imprimir} disabled={!detail.pei && !dirty}>🖨️ Imprimir</button>
          <button type="button" className="pei-btn pei-btn-primary" onClick={() => void salvar()} disabled={saving}>
            {saving ? "Salvando…" : "Salvar"}
          </button>
        </div>
      </div>

      {conflito && (
        <div className="pei-aviso" role="alert">
          <span>⚠️</span>
          <div>
            {conflito.pei ? (
              <>
                <b>{conflito.pei.updated_by_name ?? "Outra pessoa"} alterou este PEI enquanto você editava.</b>{" "}
                As duas versões mudaram: {conflito.campos.map((c) => c.label).join(", ")}. Qual fica nesses campos? O resto é juntado.
                {conflito.campos.filter((c) => c.other).map((c) => (
                  <p key={c.label} style={{ margin: "8px 0 0", whiteSpace: "pre-line", maxHeight: 160, overflow: "auto" }}><b>{c.label}, na outra versão:</b> {c.other}</p>
                ))}
              </>
            ) : <><b>Este PEI foi apagado por outra pessoa enquanto você editava.</b> O que está na tela ainda não foi salvo.</>}
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 8 }}>
              <button type="button" className="pei-btn pei-btn-primary" onClick={() => resolver("minha")}>{conflito.pei ? "Ficar com a minha" : "Criar de novo com o que está na tela"}</button>
              <button type="button" className="pei-btn" onClick={() => resolver("outra")}>{conflito.pei ? "Usar a da outra pessoa" : "Descartar e voltar à lista"}</button>
            </div>
          </div>
        </div>
      )}

      <div className="pei-steps">
        {ETAPAS.map((e, k) => (
          <button key={e} type="button" className={[k === atual ? "on" : "", stepOk[e] ? "ok" : ""].join(" ").trim() || undefined}
            onClick={() => ir(k)} aria-current={k === atual ? "step" : undefined}>
            <span className="n">{k + 1}</span> {ETAPA_LABEL[e]}
          </button>
        ))}
      </div>

      {etapa === "ident" && <PaneIdent form={form} patch={patch} detail={detail} />}
      {etapa === "aval" && <PaneAval form={form} patch={patch} />}
      {etapa === "obj" && <PaneObj form={form} patch={patch} />}
      {etapa === "adap" && <PaneAdap form={form} patch={patch} />}
      {etapa === "equipe" && <PaneEquipe form={form} patch={patch} />}
      {etapa === "acomp" && <PaneAcomp form={form} patch={patch} />}

      <div className="pei-foot">
        <span className="prog">
          <span className="pei-barra"><i style={{ width: `${totalObj ? Math.max(8, pctAlc) : 0}%` }} /></span>
          <span>{alcancados} de {totalObj} objetivo{totalObj === 1 ? "" : "s"} alcançado{alcancados === 1 ? "" : "s"}</span>
          <span>· {pctPreenchido}% preenchido</span>
        </span>
        <div className="acts">
          <button type="button" className="pei-btn" onClick={() => ir(atual - 1)} disabled={atual === 0}>← Anterior</button>
          {atual === ETAPAS.length - 1 ? (
            <button type="button" className="pei-btn pei-btn-primary" onClick={() => void salvar()} disabled={saving}>✓ Concluir</button>
          ) : (
            <button type="button" className="pei-btn pei-btn-primary" onClick={() => ir(atual + 1)}>Próximo →</button>
          )}
        </div>
      </div>
    </div>
  );
}

// ── Etapa 1 · Identificação ──────────────────────────────────
function PaneIdent({ form, patch, detail }: { form: Form; patch: Patch; detail: PeiDetail }) {
  const list = conditionList(form.condition, form.extra_conditions);
  return (
    <>
      <Card icon="👤" title="Identificação do estudante" hint="// puxado do cadastro">
        <div className="pei-c2" style={{ marginBottom: 14 }}>
          <Field label="Nome completo">
            <input type="text" value={detail.student.name} readOnly />
          </Field>
          <Field label="Matrícula">
            <input type="text" value={detail.student.internal_enrollment ?? "—"} readOnly />
          </Field>
        </div>
        <div className="pei-c2" style={{ marginBottom: 14 }}>
          <Field label="Unidade"><input type="text" value={detail.student.school_name ?? "—"} readOnly /></Field>
          <Field label="Turma"><input type="text" value={detail.student.classes ?? "Sem turma"} readOnly /></Field>
        </div>
        <Field label="Diagnóstico (marque todos)" req last group>
          <div className="pei-diags">
            {DIAG_OPTS.map((d) => (
              <label key={d.value}>
                <input
                  type="checkbox"
                  checked={d.value === "typical" ? form.condition === "typical" : list.includes(d.value)}
                  onChange={() => patch(toggleCondition(form, d.value))}
                />
                {d.label}
              </label>
            ))}
          </div>
          {hasOther(form.condition, form.extra_conditions) && (
            <OtherConditionsField value={form.condition_other} onChange={(v) => patch({ condition_other: v })} />
          )}
        </Field>
      </Card>

      <Card icon="🕒" title="Vigência e histórico">
        <div className="pei-c3" style={{ marginBottom: 14 }}>
          <Field label="Início da vigência">
            <input type="date" value={form.vigencia_inicio} onChange={(e) => patch({ vigencia_inicio: e.target.value })} />
          </Field>
          <Field label="Revisar a cada">
            <select value={form.revisao_periodo} onChange={(e) => patch({ revisao_periodo: e.target.value as "" | RevisaoPeriodo })}>
              <option value="">Não definido</option>
              {REV_OPTS.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
            </select>
          </Field>
          <Field label="Próxima revisão">
            <input type="date" value={form.proxima_revisao} onChange={(e) => patch({ proxima_revisao: e.target.value })} />
          </Field>
        </div>
        <Field label="Histórico escolar e de atendimentos" last>
          <textarea value={form.historico} onChange={(e) => patch({ historico: e.target.value })} maxLength={16000}
            placeholder="Trajetória escolar, atendimentos externos (fono, TO…), sala de recursos…" />
        </Field>
      </Card>
    </>
  );
}

function OtherConditionsField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const { selected, description } = parseOtherConditions(value);
  const update = (next: string[], text: string) => onChange(formatOtherConditions(next, text));
  return (
    <fieldset className="pei-other">
      <legend>Outros — marque todas as opções aplicáveis</legend>
      <div className="pei-checks">
        {OTHER_CONDITIONS.map((label) => (
          <label key={label}>
            <input type="checkbox" checked={selected.includes(label)}
              onChange={(e) => update(e.target.checked ? [...selected, label] : selected.filter((x) => x !== label), description)} />
            <span>{label}</span>
          </label>
        ))}
      </div>
      <label>
        <span className="pei-fl">Descrição complementar ou outra condição</span>
        <textarea aria-label="Descrição da condição (Outros)" value={description}
          maxLength={CONDITION_OTHER_MAX - formatOtherConditions(OTHER_CONDITIONS, "").length - 1}
          placeholder="Se necessário, descreva conforme o laudo." onChange={(e) => update(selected, e.target.value)} />
      </label>
      <small>Você pode marcar várias opções. Se nenhuma se aplicar, preencha a descrição.</small>
    </fieldset>
  );
}

// ── Etapa 2 · Avaliação inicial ──────────────────────────────
function PaneAval({ form, patch }: { form: Form; patch: Patch }) {
  const setArea = (i: number, p: Partial<AvaliacaoArea>) =>
    patch({ avaliacao_areas: form.avaliacao_areas.map((a, k) => (k === i ? { ...a, ...p } : a)) });
  return (
    <>
      <Card icon="📋" title="Nível de partida por área" hint="// o que já faz, com apoio e ainda não faz">
        <div className="pei-areas">
          {AREAS.map((meta, i) => {
            const area = form.avaliacao_areas[i];
            return (
              <div className="pei-area" key={meta.chave}>
                <div className="at">
                  <span style={{ fontSize: 18 }}>{meta.icon}</span>
                  <span><span className="an">{meta.nome}</span><span className="ad">{meta.desc}</span></span>
                </div>
                <div className="pei-niv" role="radiogroup" aria-label={meta.nome}>
                  {NIVEIS.map((n) => (
                    <label key={n.value}>
                      <input type="radio" name={`niv-${meta.chave}`} checked={area.nivel === n.value}
                        onChange={() => setArea(i, { nivel: n.value })} />
                      <span className="ni">{n.label}</span>
                    </label>
                  ))}
                </div>
                <textarea value={area.descricao} onChange={(e) => setArea(i, { descricao: e.target.value })} maxLength={8000}
                  placeholder="O que o estudante já faz nesta área, com que apoio e o que ainda não faz." />
              </div>
            );
          })}
        </div>
      </Card>

      <Card icon="✨" title="Potencialidades e barreiras">
        <div className="pei-c2">
          <Field label="Potencialidades e interesses" last>
            <textarea value={form.potencias} onChange={(e) => patch({ potencias: e.target.value })}
              placeholder="Um item por linha. Ex.: Memória visual muito boa" />
          </Field>
          <Field label="Barreiras à aprendizagem" last>
            <textarea value={form.barreiras} onChange={(e) => patch({ barreiras: e.target.value })}
              placeholder="Um item por linha. Ex.: Ruído alto dispersa" />
          </Field>
        </div>
        <p className="pei-hint2">Uma linha por item.</p>
      </Card>
    </>
  );
}

// ── Etapa 3 · Objetivos ──────────────────────────────────────
function PaneObj({ form, patch }: { form: Form; patch: Patch }) {
  const setObj = (i: number, p: Partial<Objetivo>) => patch({ objetivos: form.objetivos.map((o, k) => (k === i ? { ...o, ...p } : o)) });
  const addObj = () => patch({ objetivos: [...form.objetivos, { texto: "", bncc: [], prazo: "curto", nivel_apoio: "continuo", situacao: "nao_iniciado" }] });
  const removeObj = (i: number) => patch({ objetivos: form.objetivos.filter((_, k) => k !== i) });

  return (
    <Card icon="🎯" title="Objetivos do ciclo" hint="// mensuráveis e ligados à BNCC">
      {form.objetivos.map((o, i) => (
        <div className="pei-obj" key={i}>
          <div className="oh">
            <span className="on">{i + 1}</span>
            <span className="oi">
              <input type="text" value={o.texto} maxLength={4000} onChange={(e) => setObj(i, { texto: e.target.value })}
                placeholder="Escreva o objetivo como comportamento observável" aria-label={`Objetivo ${i + 1}`} />
            </span>
            <button type="button" className="pei-rm" title="Remover" aria-label={`Remover objetivo ${i + 1}`} onClick={() => removeObj(i)}>×</button>
          </div>
          <div className="pei-bncc">
            {o.bncc.map((cod, j) => (
              <span className="pei-hab" key={j}>
                {cod}
                <button type="button" aria-label={`Remover ${cod}`} onClick={() => setObj(i, { bncc: o.bncc.filter((_, x) => x !== j) })}>×</button>
              </span>
            ))}
            {o.bncc.length < 30 && (
              <BnccInput onAdd={(cod) => {
                const up = cod.trim().toUpperCase().slice(0, 40);
                if (up && !o.bncc.includes(up)) setObj(i, { bncc: [...o.bncc, up] });
              }} />
            )}
          </div>
          <div className="pei-meta">
            <label>
              <span className="k">Prazo</span>
              <select value={o.prazo} onChange={(e) => setObj(i, { prazo: e.target.value as Prazo })}>
                {PRAZO_OPTS.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
              </select>
            </label>
            <label>
              <span className="k">Nível de apoio</span>
              <select value={o.nivel_apoio} onChange={(e) => setObj(i, { nivel_apoio: e.target.value as NivelApoio })}>
                {APOIO_OPTS.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
              </select>
            </label>
            <label>
              <span className="k">Situação</span>
              <select value={o.situacao} onChange={(e) => setObj(i, { situacao: e.target.value as Situacao })}>
                {SIT_OPTS.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
              </select>
            </label>
          </div>
        </div>
      ))}
      {form.objetivos.length < 60 && (
        <button type="button" className="pei-addbtn" onClick={addObj}>+ Adicionar objetivo</button>
      )}
      <p className="pei-hint2">
        Escreva o objetivo como comportamento observável — o que o estudante fará, em que condição e com qual apoio.
        É isso que permite avaliar no fim do ciclo.
      </p>
    </Card>
  );
}

/** Campo de código BNCC: Enter adiciona o que foi digitado; sugere habilidades cadastradas. */
function BnccInput({ onAdd }: { onAdd: (code: string) => void }) {
  const [v, setV] = useState("");
  const [sug, setSug] = useState<{ q: string; items: { code: string; description: string }[] }>({ q: "", items: [] });
  const [focus, setFocus] = useState(false);
  const term = v.trim();

  useEffect(() => {
    if (term.length < 2) return;
    let alive = true;
    const t = window.setTimeout(() => {
      peiApi.bncc(term)
        .then((items) => { if (alive) setSug({ q: term, items: Array.isArray(items) ? items : [] }); })
        .catch(() => { /* sem sugestão: digita o código */ });
    }, 250);
    return () => { alive = false; window.clearTimeout(t); };
  }, [term]);

  const answered = focus && term.length >= 2 && sug.q === term;
  const items = answered ? sug.items : [];
  const commit = (code: string) => { if (code.trim()) onAdd(code); setV(""); };

  return (
    <>
      <input
        className="pei-habin"
        type="text"
        value={v}
        onChange={(e) => setV(e.target.value)}
        onFocus={() => setFocus(true)}
        onBlur={() => window.setTimeout(() => setFocus(false), 150)}
        onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); commit(v); } }}
        placeholder="+ EF04LP01 ou palavra-chave"
        aria-label="Adicionar código BNCC"
      />
      {items.length > 0 && (
        <div className="pei-sug" role="listbox">
          {items.map((s) => (
            <button key={s.code} type="button" role="option" aria-selected={false}
              onMouseDown={(e) => e.preventDefault()} onClick={() => commit(s.code)}>
              <b>{s.code}</b>{s.description.length > 140 ? `${s.description.slice(0, 140)}…` : s.description}
            </button>
          ))}
        </div>
      )}
      {answered && items.length === 0 && (
        <div className="pei-sug" role="status">
          <p className="pei-sug-empty">Nenhuma habilidade encontrada — aperte Enter para adicionar o código digitado.</p>
        </div>
      )}
    </>
  );
}

// ── Etapa 4 · Adaptações ─────────────────────────────────────
function PaneAdap({ form, patch }: { form: Form; patch: Patch }) {
  const toggleAcesso = (k: AdaptacaoAcesso) => patch({
    adaptacoes_acesso: form.adaptacoes_acesso.includes(k) ? form.adaptacoes_acesso.filter((x) => x !== k) : [...form.adaptacoes_acesso, k],
  });
  const toggleSignif = (k: AdaptacaoSignificativa) => patch({
    adaptacoes_significativas: form.adaptacoes_significativas.includes(k)
      ? form.adaptacoes_significativas.filter((x) => x !== k) : [...form.adaptacoes_significativas, k],
  });
  return (
    <Card icon="⚙️" title="Adaptações curriculares" hint="// valem para as avaliações">
      <div className="pei-aviso">
        <span>⚡</span>
        <span><b>O que você marcar aqui vale para as avaliações deste estudante.</b> Toda a equipe vê estas adaptações no PEI.</span>
      </div>
      <div className="pei-grp2">De acesso — não alteram o conteúdo</div>
      <div className="pei-adp">
        {ADAPTACOES_ACESSO.map((k) => (
          <Switch key={k} tt={ACESSO_META[k].tt} ds={ACESSO_META[k].ds} checked={form.adaptacoes_acesso.includes(k)} onToggle={() => toggleAcesso(k)} />
        ))}
      </div>
      <div className="pei-grp2">Significativas — alteram objetivo ou conteúdo</div>
      <div className="pei-adp">
        {ADAPTACOES_SIGNIFICATIVAS.map((k) => (
          <Switch key={k} tt={SIGNIF_META[k].tt} ds={SIGNIF_META[k].ds} checked={form.adaptacoes_significativas.includes(k)} onToggle={() => toggleSignif(k)} />
        ))}
      </div>
      <div className="pei-grp2">Critérios de avaliação</div>
      <Field label="Como este estudante será avaliado" last>
        <textarea value={form.criterios_avaliacao} onChange={(e) => patch({ criterios_avaliacao: e.target.value })} maxLength={8000}
          placeholder="Por evidência de progresso frente aos objetivos do PEI, e não por comparação com a turma…" />
      </Field>
    </Card>
  );
}

function Switch({ tt, ds, checked, onToggle }: { tt: string; ds: string; checked: boolean; onToggle: () => void }) {
  return (
    <label className="pei-sw">
      <span><span className="tt">{tt}</span><span className="ds">{ds}</span></span>
      <input type="checkbox" checked={checked} onChange={onToggle} />
    </label>
  );
}

// ── Etapa 5 · Recursos e equipe ──────────────────────────────
function PaneEquipe({ form, patch }: { form: Form; patch: Patch }) {
  const setPes = (i: number, p: Partial<EquipeMembro>) => patch({ equipe: form.equipe.map((m, k) => (k === i ? { ...m, ...p } : m)) });
  const addPes = () => patch({ equipe: [...form.equipe, { nome: "", funcao: FUNCOES[0] }] });
  const removePes = (i: number) => patch({ equipe: form.equipe.filter((_, k) => k !== i) });
  const cores = ["#f0c040", "#34d399", "#38bdf8", "#f97316"];
  return (
    <>
      <Card icon="📦" title="Recursos e estratégias">
        <Field label="Recursos e tecnologia assistiva">
          <textarea value={form.recursos_assistivos} onChange={(e) => patch({ recursos_assistivos: e.target.value })} maxLength={8000}
            placeholder="Quadro de rotina visual, timer, fones abafadores, prancha de comunicação, material concreto…" />
        </Field>
        <Field label="Estratégias em sala">
          <textarea value={form.estrategias_sala} onChange={(e) => patch({ estrategias_sala: e.target.value })} maxLength={8000}
            placeholder="Antecipar mudanças, dividir a tarefa em etapas visíveis, usar os interesses como contexto…" />
        </Field>
        <Field label="Orientações à família" last>
          <textarea value={form.orientacoes_familia} onChange={(e) => patch({ orientacoes_familia: e.target.value })} maxLength={8000}
            placeholder="Manter a rotina visual em casa, avisar alterações na medicação, reforçar a leitura diária…" />
        </Field>
      </Card>

      <Card icon="👥" title="Equipe responsável" hint="// quem assina o plano">
        {form.equipe.map((m, i) => (
          <div className="pei-pes" key={i}>
            <span className="pei-av" style={{ background: cores[i % cores.length] }}>{m.nome.trim() ? initials(m.nome) : "+"}</span>
            <span className="tx">
              <input type="text" value={m.nome} maxLength={200} onChange={(e) => setPes(i, { nome: e.target.value })} placeholder="Nome" aria-label={`Nome do participante ${i + 1}`} />
              <select value={m.funcao} onChange={(e) => setPes(i, { funcao: e.target.value })} aria-label={`Função do participante ${i + 1}`}>
                {FUNCOES.map((f) => <option key={f} value={f}>{f}</option>)}
                {m.funcao && !FUNCOES.includes(m.funcao) && <option value={m.funcao}>{m.funcao}</option>}
              </select>
            </span>
            <button type="button" className="pei-rm" title="Remover" aria-label={`Remover participante ${i + 1}`} onClick={() => removePes(i)}>×</button>
          </div>
        ))}
        {form.equipe.length < 30 && (
          <button type="button" className="pei-addbtn" onClick={addPes}>+ Adicionar participante</button>
        )}
      </Card>
    </>
  );
}

// ── Etapa 6 · Acompanhamento ─────────────────────────────────
function PaneAcomp({ form, patch }: { form: Form; patch: Patch }) {
  const setCic = (i: number, p: Partial<Ciclo>) => patch({ ciclos: form.ciclos.map((c, k) => (k === i ? { ...c, ...p } : c)) });
  const addCic = () => patch({
    ciclos: [...form.ciclos, { rotulo: "", descricao: "", status: "em_aberto", obj_alcancados: 0, obj_total: 0, data: new Date().toISOString() }],
  });
  const removeCic = (i: number) => patch({ ciclos: form.ciclos.filter((_, k) => k !== i) });
  const setAssin = (i: number, on: boolean) => {
    const d = new Date();
    const hoje = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    patch({ equipe: form.equipe.map((m, k) => (k === i ? { ...m, assinado: on, assinado_em: on ? hoje : undefined } : m)) });
  };
  const badge = (iso?: string) => {
    const d = iso ? new Date(iso) : null;
    if (!d || Number.isNaN(d.getTime())) return { m: "—", n: "—" };
    return { m: MESES[d.getMonth()], n: String(d.getDate()).padStart(2, "0") };
  };
  const ENC: Record<string, string> = {
    manter: "Manter", avancar: "Avançar", rever: "Rever objetivos", reduzir_apoio: "Reduzir apoio", reavaliar: "Reavaliação",
  };

  return (
    <>
      <Card icon="🗂️" title="Registro por ciclo" hint="// histórico do plano">
        {form.ciclos.map((c, i) => {
          const b = badge(c.data);
          return (
            <div className={`pei-cic${c.status === "em_aberto" ? " aberto" : ""}`} key={i}>
              <div className="row">
                <span className="cd"><span className="m">{b.m}</span><span className="n">{b.n}</span></span>
                <span className="rot">
                  <input type="text" value={c.rotulo} maxLength={120} onChange={(e) => setCic(i, { rotulo: e.target.value })} placeholder="Ex.: 2º bimestre" aria-label={`Ciclo ${i + 1}`} />
                </span>
                <select className="stsel" value={c.status} onChange={(e) => setCic(i, { status: e.target.value as Ciclo["status"] })} aria-label={`Situação do ciclo ${i + 1}`}>
                  {CIC_STATUS.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
                </select>
                <button type="button" className="pei-rm" title="Remover" aria-label={`Remover ciclo ${i + 1}`} onClick={() => removeCic(i)}>×</button>
              </div>
              <textarea value={c.descricao} maxLength={8000} onChange={(e) => setCic(i, { descricao: e.target.value })}
                placeholder="Evolução no ciclo, o que avançou, o que permanece, encaminhamentos…" />
              <div className="pei-objn">
                <label>
                  <span className="k">Objetivos alcançados</span>
                  <input type="number" min={0} max={1000} value={c.obj_alcancados ?? 0}
                    onChange={(e) => setCic(i, { obj_alcancados: Math.min(1000, Math.max(0, Number(e.target.value) || 0)) })} />
                </label>
                <label>
                  <span className="k">Total de objetivos</span>
                  <input type="number" min={0} max={1000} value={c.obj_total ?? 0}
                    onChange={(e) => setCic(i, { obj_total: Math.min(1000, Math.max(0, Number(e.target.value) || 0)) })} />
                </label>
              </div>
              {(c.barreiras_permanecem || c.encaminhamento) && (
                <p className="extra">
                  {c.barreiras_permanecem ? `Barreiras que permanecem: ${c.barreiras_permanecem}` : ""}
                  {c.barreiras_permanecem && c.encaminhamento ? " · " : ""}
                  {c.encaminhamento ? `Encaminhamento: ${ENC[c.encaminhamento] ?? c.encaminhamento}` : ""}
                </p>
              )}
            </div>
          );
        })}
        {form.ciclos.length < 40 && (
          <button type="button" className="pei-addbtn" onClick={addCic}>+ Registrar acompanhamento do ciclo</button>
        )}
      </Card>

      <Card icon="✍️" title="Ciência e assinaturas">
        {form.equipe.length === 0 ? (
          <p className="pei-hint2">Adicione participantes na etapa “Recursos e equipe” para coletar as assinaturas aqui.</p>
        ) : (
          <div className="pei-adp">
            {form.equipe.map((m, i) => (
              <label className="pei-sw" key={i}>
                <span>
                  <span className="tt">{m.nome.trim() || "Participante"} · {m.funcao}</span>
                  <span className="ds">{m.assinado ? `Assinado em ${fmtDate(m.assinado_em)}` : "Aguardando ciência"}</span>
                </span>
                <input type="checkbox" checked={!!m.assinado} onChange={(e) => setAssin(i, e.target.checked)} />
              </label>
            ))}
          </div>
        )}
      </Card>
    </>
  );
}

// ── Primitivos ───────────────────────────────────────────────
function Card({ icon, title, hint, children }: { icon: string; title: string; hint?: string; children: React.ReactNode }) {
  return (
    <section className="pei-card">
      <div className="pei-ch">
        <span className="b" aria-hidden>{icon}</span>
        <h2>{title}</h2>
        {hint && <span className="hint">{hint}</span>}
      </div>
      <div className="pei-cb">{children}</div>
    </section>
  );
}

/** Campo com rótulo. "group" = grupo de opções (não envolve num <label>). */
function Field({ label, req, last, group, children }: {
  label: string; req?: boolean; last?: boolean; group?: boolean; children: React.ReactNode;
}) {
  const Tag = group ? "div" : "label";
  return (
    <Tag className="pei-fgrp" style={last ? { marginBottom: 0 } : undefined}>
      <span className="pei-fl">{label} {req && <span className="req">*</span>}</span>
      {children}
    </Tag>
  );
}
