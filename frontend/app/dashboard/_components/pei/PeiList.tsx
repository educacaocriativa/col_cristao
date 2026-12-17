"use client";

import "./pei.css";
import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { peiApi } from "../../../_lib/api";
import { notify } from "../../../_lib/notify";
import { plain } from "../../../_lib/materiaisAdaptados";
import {
  DIAG_COLOR, DIAG_SHORT, ENCAMINHAMENTO_OPTS, STATUS_META, conditionList, cycleLabel, fmtDate, initials,
  type Condition, type Encaminhamento, type PeiList as PeiListData, type PeiListRow, type PeiStatus,
} from "../../../_lib/pei";

type Scope = "todos" | PeiStatus | "sempei";
type DiagFilter = "todos" | Exclude<Condition, "typical">;
const DIAG_ORDER: Exclude<Condition, "typical">[] = ["tea1", "tea2", "tea3", "giftedness", "adhd", "visual", "dyslexia", "other"];

const plural = (n: number) => (n === 1 ? "" : "s");

export function openPeiPrint(studentId: string) {
  window.open(`/pei-imprimir/${studentId}`, "_blank", "noopener");
}

/** Lista de PEIs (direção, pedagógico e professor). basePath = rota da área, ex.: /dashboard/piloto/pei */
export default function PeiList({ basePath }: { basePath: string }) {
  const router = useRouter();
  const [data, setData] = useState<PeiListData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [scope, setScope] = useState<Scope>("todos");
  const [diag, setDiag] = useState<DiagFilter>("todos");
  const [busca, setBusca] = useState("");
  const [followup, setFollowup] = useState<PeiListRow | null>(null);

  useEffect(() => {
    let alive = true;
    peiApi.list()
      .then((d) => { if (alive) { setData(d); setError(null); } })
      .catch((e) => { if (alive) setError(e instanceof Error ? e.message : "Não foi possível carregar os PEIs."); });
    return () => { alive = false; };
  }, [reload]);

  const loading = !data && !error;
  const peis = useMemo(() => data?.peis ?? [], [data]);
  const semPei = useMemo(() => data?.sem_pei ?? [], [data]);
  const multiSchool = useMemo(
    () => new Set([...peis, ...semPei].map((r) => r.school_name)).size > 1,
    [peis, semPei],
  );

  const counts = useMemo(() => ({
    todos: peis.length,
    vigente: peis.filter((r) => r.status === "vigente").length,
    elaboracao: peis.filter((r) => r.status === "elaboracao").length,
    revisao: peis.filter((r) => r.status === "revisao").length,
    sempei: semPei.length,
  }), [peis, semPei]);

  const q = plain(busca.trim());
  const filtered = useMemo(() => peis.filter((r) => {
    const okScope = scope === "todos" || r.status === scope;
    const okDiag = diag === "todos" || conditionList(r.condition, r.extra_conditions).includes(diag);
    const okBusca = !q
      || plain(r.name).includes(q)
      || plain(r.classes ?? "").includes(q)
      || conditionList(r.condition, r.extra_conditions).some((c) => plain(DIAG_SHORT[c]).includes(q));
    return okScope && okDiag && okBusca;
  }), [peis, scope, diag, q]);

  const filteredSemPei = useMemo(() => semPei.filter((r) =>
    !q || plain(r.name).includes(q) || plain(r.classes ?? "").includes(q),
  ), [semPei, q]);

  const open = (id: string) => router.push(`${basePath}/${id}`);

  return (
    <div className="pei-root">
      <div className="pei-toprow">
        <div className="pei-head">
          <h1>Plano Educacional Individualizado</h1>
          <p>
            Um plano por estudante, com avaliação inicial, objetivos ligados à BNCC, adaptações curriculares e
            registro de acompanhamento.
          </p>
        </div>
        <button type="button" className="pei-btn pei-btn-primary" onClick={() => { setScope("sempei"); setDiag("todos"); }}>
          + Novo PEI
        </button>
      </div>

      <div className="pei-kpis">
        <Kpi label="📄 PEIs vigentes" value={counts.vigente} hint={`${cycleLabel(undefined)} de ${new Date().getFullYear()}`} />
        <Kpi label="✏️ Em elaboração" value={counts.elaboracao} hint="aguardando objetivos ou vigência" />
        <Kpi label="📅 Revisões vencidas" value={counts.revisao} hint="revisão periódica" coral />
        <Kpi label="👤 Sem PEI" value={counts.sempei} hint="estudantes sem plano" />
      </div>

      <div className="pei-scope" role="tablist" aria-label="Situação do PEI">
        <ScopeBtn on={scope === "todos"} onClick={() => setScope("todos")} label="Todos os PEIs" n={counts.todos} />
        <ScopeBtn on={scope === "vigente"} onClick={() => setScope("vigente")} label="Vigentes" n={counts.vigente} />
        <ScopeBtn on={scope === "elaboracao"} onClick={() => setScope("elaboracao")} label="Em elaboração" n={counts.elaboracao} />
        <ScopeBtn on={scope === "revisao"} onClick={() => setScope("revisao")} label="Em revisão" n={counts.revisao} />
        <ScopeBtn on={scope === "sempei"} onClick={() => setScope("sempei")} label="Sem PEI" n={counts.sempei} />
      </div>

      <div className="pei-bar">
        <input
          type="text"
          className="pei-input pei-search"
          value={busca}
          onChange={(e) => setBusca(e.target.value)}
          placeholder={scope === "sempei" ? "Buscar estudante ou turma…" : "Buscar estudante, turma ou diagnóstico…"}
          aria-label="Buscar"
        />
        {scope !== "sempei" && (
          <div className="pei-chips">
            <button type="button" className={diag === "todos" ? "on" : undefined} onClick={() => setDiag("todos")}>Todos</button>
            {DIAG_ORDER.map((d) => (
              <button key={d} type="button" className={diag === d ? "on" : undefined} onClick={() => setDiag(d)}>
                {d === "visual" ? "Deficiência visual" : DIAG_SHORT[d]}
              </button>
            ))}
          </div>
        )}
      </div>

      {loading ? (
        <><div className="pei-skel" /><div className="pei-skel" /></>
      ) : error ? (
        <div className="pei-state">
          <div className="ic">⚠️</div>
          <h2>Não foi possível carregar</h2>
          <p>{error}</p>
          <button type="button" className="pei-btn pei-btn-primary" onClick={() => { setError(null); setReload((n) => n + 1); }}>
            Tentar de novo
          </button>
        </div>
      ) : scope === "sempei" ? (
        <div className="pei-tbl">
          <div className="scroll">
            <table>
              <thead>
                <tr>
                  <th>Estudante</th>
                  <th className="pei-hide-sm">Turma</th>
                  {multiSchool && <th className="pei-hide-sm">Unidade</th>}
                  <th>Ações</th>
                </tr>
              </thead>
              <tbody>
                {filteredSemPei.length === 0 ? (
                  <tr><td colSpan={4} className="pei-empty">
                    {semPei.length === 0 ? "Todos os estudantes já têm PEI." : "Nenhum estudante encontrado."}
                  </td></tr>
                ) : filteredSemPei.slice(0, 300).map((r) => (
                  <tr key={r.id}>
                    <td>
                      <div className="pei-who">
                        <span className="pei-av" style={{ background: "#94a3b8" }}>{initials(r.name)}</span>
                        <div><div className="nm">{r.name}</div></div>
                      </div>
                    </td>
                    <td className="pei-hide-sm">{r.classes ?? "—"}</td>
                    {multiSchool && <td className="pei-hide-sm">{r.school_name ?? "—"}</td>}
                    <td>
                      <div className="pei-acts">
                        <button type="button" className="txt" onClick={() => open(r.id)} aria-label={`Criar PEI de ${r.name}`}>
                          + Criar PEI
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="pei-tfoot">
            <span>
              {filteredSemPei.length} estudante{plural(filteredSemPei.length)} sem PEI
              {filteredSemPei.length > 300 ? " · mostrando os 300 primeiros, use a busca" : ""}
            </span>
          </div>
        </div>
      ) : peis.length === 0 ? (
        <div className="pei-state">
          <div className="ic">🤝</div>
          <h2>Nenhum PEI cadastrado ainda</h2>
          <p>Escolha um estudante na aba “Sem PEI” para criar o primeiro plano.</p>
          <button type="button" className="pei-btn pei-btn-primary" onClick={() => setScope("sempei")}>Escolher estudante</button>
        </div>
      ) : (
        <div className="pei-tbl">
          <div className="scroll">
            <table>
              <thead>
                <tr>
                  <th>Estudante</th>
                  <th>Diagnóstico</th>
                  <th className="pei-hide-sm">Turma</th>
                  <th>Objetivos</th>
                  <th className="pei-hide-sm">Próxima revisão</th>
                  <th>Situação</th>
                  <th>Ações</th>
                </tr>
              </thead>
              <tbody>
                {filtered.length === 0 ? (
                  <tr><td colSpan={7} className="pei-empty">Nenhum estudante nesta visão.</td></tr>
                ) : filtered.map((r) => (
                  <Row key={r.id} row={r} multiSchool={multiSchool} onOpen={open} onFollowup={setFollowup} />
                ))}
              </tbody>
            </table>
          </div>
          <div className="pei-tfoot">
            <span>
              {filtered.length} estudante{plural(filtered.length)} · {counts.vigente} PEI{plural(counts.vigente)} vigente{plural(counts.vigente)}
            </span>
          </div>
        </div>
      )}

      {followup && (
        <FollowupModal
          row={followup}
          onClose={() => setFollowup(null)}
          onSaved={() => {
            setFollowup(null);
            notify("Acompanhamento registrado no PEI.", "success");
            setReload((n) => n + 1);
          }}
        />
      )}
    </div>
  );
}

function Kpi({ label, value, hint, coral }: { label: string; value: number; hint: string; coral?: boolean }) {
  return (
    <div className={`pei-kpi${coral ? " co" : ""}`}>
      <div className="lb">{label}</div>
      <div className="n">{value}</div>
      <div className="d">{hint}</div>
    </div>
  );
}

function ScopeBtn({ on, onClick, label, n }: { on: boolean; onClick: () => void; label: string; n: number }) {
  return (
    <button type="button" role="tab" aria-selected={on} className={on ? "on" : undefined} onClick={onClick}>
      {label} <span className="n">{n}</span>
    </button>
  );
}

function Row({ row, multiSchool, onOpen, onFollowup }: {
  row: PeiListRow; multiSchool: boolean; onOpen: (id: string) => void; onFollowup: (r: PeiListRow) => void;
}) {
  const conds = conditionList(row.condition, row.extra_conditions);
  const main = conds[0] ?? "typical";
  const pct = row.objetivos_total ? Math.round((row.objetivos_alcancados / row.objetivos_total) * 100) : 0;
  const st = STATUS_META[row.status];
  return (
    <tr>
      <td>
        <div className="pei-who">
          <span className="pei-av" style={{ background: DIAG_COLOR[main] }}>{initials(row.name)}</span>
          <div>
            <div className="nm">{row.name}</div>
            {multiSchool && <div className="em">{row.school_name}</div>}
          </div>
        </div>
      </td>
      <td>
        {(conds.length ? conds : (["typical"] as Condition[])).map((c) => (
          <span key={c} className="pei-pill" style={{ background: `${DIAG_COLOR[c]}22`, color: DIAG_COLOR[c] }}>{DIAG_SHORT[c]}</span>
        ))}
      </td>
      <td className="pei-hide-sm">{row.classes ?? "—"}</td>
      <td>
        <div className="pei-prog">
          <span>{row.objetivos_total ? `${row.objetivos_alcancados} de ${row.objetivos_total}` : "—"}</span>
          {row.objetivos_total ? <span className="pei-barra"><i style={{ width: `${pct}%` }} /></span> : null}
        </div>
      </td>
      <td className="pei-hide-sm">{fmtDate(row.proxima_revisao)}</td>
      <td><span className="pei-st" style={{ color: st.color }}><span className="dot" style={{ background: st.color }} /> {st.label}</span></td>
      <td>
        <div className="pei-acts">
          <button type="button" title="Abrir PEI" aria-label={`Abrir PEI de ${row.name}`} onClick={() => onOpen(row.id)}>✏️</button>
          <button type="button" title="Registrar acompanhamento" aria-label={`Registrar acompanhamento de ${row.name}`} onClick={() => onFollowup(row)}>📋</button>
          <button type="button" title="Imprimir" aria-label={`Imprimir PEI de ${row.name}`} onClick={() => openPeiPrint(row.id)}>🖨️</button>
        </div>
      </td>
    </tr>
  );
}

function FollowupModal({ row, onClose, onSaved }: { row: PeiListRow; onClose: () => void; onSaved: () => void }) {
  const [evolucao, setEvolucao] = useState("");
  const [barreiras, setBarreiras] = useState("");
  const [encaminhamento, setEncaminhamento] = useState<Encaminhamento>("manter");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const rotulo = cycleLabel(row.revisao_periodo);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && !saving) onClose(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose, saving]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!evolucao.trim()) { setError("Descreva a evolução observada."); return; }
    setSaving(true);
    setError(null);
    try {
      await peiApi.followup(row.id, {
        rotulo, evolucao: evolucao.trim(), barreiras_permanecem: barreiras.trim(), encaminhamento,
      });
      onSaved();
    } catch (err) {
      if (err instanceof Error && err.message === "DEMO_READONLY") { setSaving(false); return; }
      setError(err instanceof Error ? err.message : "Não foi possível registrar o acompanhamento.");
      setSaving(false);
    }
  }

  return (
    <div className="pei-ovl" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget && !saving) onClose(); }}>
      <form className="pei-mdl" role="dialog" aria-modal="true" aria-labelledby="pei-acomp-title" onSubmit={submit}>
        <div className="pei-mh">
          <div>
            <span className="kk">Acompanhamento</span>
            <h2 id="pei-acomp-title">Registrar evolução de {row.name}</h2>
            <p>Registro do ciclo · entra no histórico do PEI.</p>
          </div>
          <button type="button" className="x" onClick={onClose} disabled={saving} aria-label="Fechar">×</button>
        </div>
        <div className="pei-mb">
          <div className="pei-dl">
            <div className="it"><span className="k2">Ciclo</span><span className="v2">{rotulo}</span></div>
            <div className="it"><span className="k2">Objetivos alcançados</span><span className="v2">{row.objetivos_alcancados} de {row.objetivos_total}</span></div>
          </div>
          <label className="pei-fgrp">
            <span className="pei-fl">Evolução observada <span className="req">*</span></span>
            <textarea autoFocus value={evolucao} onChange={(e) => setEvolucao(e.target.value)} maxLength={4000}
              placeholder="O que o estudante passou a fazer com autonomia, com apoio, e o que ainda não realiza." />
          </label>
          <label className="pei-fgrp">
            <span className="pei-fl">Barreiras que permanecem</span>
            <textarea value={barreiras} onChange={(e) => setBarreiras(e.target.value)} maxLength={4000}
              placeholder="Ex.: dificuldade em transições de atividade sem aviso prévio." />
          </label>
          <label className="pei-fgrp">
            <span className="pei-fl">Encaminhamento para o próximo ciclo</span>
            <select value={encaminhamento} onChange={(e) => setEncaminhamento(e.target.value as Encaminhamento)}>
              {ENCAMINHAMENTO_OPTS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          </label>
          {error && <p className="pei-err" role="alert">{error}</p>}
        </div>
        <div className="pei-mf">
          <span className="note">Compartilhado com a coordenação</span>
          <div style={{ display: "flex", gap: 8 }}>
            <button type="button" className="pei-btn" onClick={onClose} disabled={saving}>Cancelar</button>
            <button type="submit" className="pei-btn pei-btn-primary" disabled={saving || !evolucao.trim()}>
              {saving ? "Registrando…" : "Registrar"}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
