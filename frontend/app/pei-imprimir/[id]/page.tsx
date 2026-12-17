"use client";

import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { peiApi } from "../../_lib/api";
import {
  ACESSO_META, AREAS, ENCAMINHAMENTO_OPTS, NIVEIS, PRAZO_OPTS, APOIO_OPTS, REV_OPTS, SIGNIF_META, SIT_OPTS, STATUS_META,
  conditionList, DIAG_OPTS, fmtDate, type PeiDetail,
} from "../../_lib/pei";

// Versão para imprimir / salvar em PDF do PEI de um aluno. Fica fora do painel
// para sair só o documento. O acesso é o mesmo da API (a página não mostra nada
// a quem não pode ver o PEI).

const label = <T extends string>(opts: { value: T; label: string }[], v: T | null | undefined) =>
  opts.find((o) => o.value === v)?.label ?? "—";

export default function PeiImprimirPage() {
  const params = useParams<{ id: string }>();
  const id = params?.id ?? "";
  const [data, setData] = useState<PeiDetail | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!id) return;
    let alive = true;
    peiApi.get(id)
      .then((d) => { if (alive) setData(d); })
      .catch((e) => { if (alive) setError(e instanceof Error ? e.message : "Não foi possível carregar o PEI."); });
    return () => { alive = false; };
  }, [id]);

  useEffect(() => {
    if (!data?.pei) return;
    document.title = `PEI — ${data.student.name}`;
    const t = window.setTimeout(() => window.print(), 400);
    return () => window.clearTimeout(t);
  }, [data]);

  if (error) return <Shell><p className="msg">{error}</p></Shell>;
  if (!data) return <Shell><p className="msg">Carregando o PEI…</p></Shell>;
  if (!data.pei) return <Shell><p className="msg">Este estudante ainda não tem PEI salvo.</p></Shell>;

  const { student, pei } = data;
  const c = pei.content;
  const diags = conditionList(pei.condition, pei.extra_conditions);
  const diagLabels = diags.length
    ? diags.map((d) => DIAG_OPTS.find((o) => o.value === d)?.label ?? d).join("; ")
    : "Sem diagnóstico específico";
  const areas = new Map((c.avaliacao_areas ?? []).map((a) => [a.chave, a]));
  const objetivos = c.objetivos ?? [];

  return (
    <Shell>
      <div className="noprint bar">
        <button type="button" onClick={() => window.print()}>Imprimir / salvar em PDF</button>
        <button type="button" onClick={() => window.close()}>Fechar</button>
      </div>

      <header>
        <div>
          <p className="kk">Colégio Cristão · Plano Educacional Individualizado</p>
          <h1>{student.name}</h1>
          <p className="sub">
            {student.school_name ?? ""}{student.classes ? ` · ${student.classes}` : ""}
            {student.internal_enrollment ? ` · Matrícula ${student.internal_enrollment}` : ""}
          </p>
        </div>
        <div className="status">{STATUS_META[pei.status].label}</div>
      </header>
      <p className="conf">Documento confidencial — contém dados de saúde do estudante. Uso restrito à equipe escolar e à família.</p>

      <Section n={1} title="Identificação">
        <Dl items={[
          ["Diagnóstico", diagLabels],
          ...(pei.condition_other ? [["Outros (conforme o laudo)", pei.condition_other] as [string, string]] : []),
          ["Início da vigência", fmtDate(pei.vigencia_inicio)],
          ["Revisar a cada", label(REV_OPTS, c.revisao_periodo ?? null)],
          ["Próxima revisão", fmtDate(pei.proxima_revisao)],
        ]} />
        <Text title="Histórico escolar e de atendimentos" value={c.historico} />
      </Section>

      <Section n={2} title="Avaliação inicial">
        <table>
          <thead><tr><th>Área</th><th>Nível</th><th>Descrição</th></tr></thead>
          <tbody>
            {AREAS.map((a) => {
              const v = areas.get(a.chave);
              return (
                <tr key={a.chave}>
                  <td><b>{a.nome}</b></td>
                  <td>{label(NIVEIS, v?.nivel ?? null)}</td>
                  <td className="pre">{v?.descricao || "—"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <div className="two">
          <List title="Potencialidades e interesses" items={c.potencias} />
          <List title="Barreiras à aprendizagem" items={c.barreiras} />
        </div>
      </Section>

      <Section n={3} title="Objetivos">
        {objetivos.length === 0 ? <p className="muted">Nenhum objetivo registrado.</p> : (
          <table>
            <thead><tr><th>#</th><th>Objetivo</th><th>BNCC</th><th>Prazo</th><th>Apoio</th><th>Situação</th></tr></thead>
            <tbody>
              {objetivos.map((o, i) => (
                <tr key={i}>
                  <td>{i + 1}</td>
                  <td className="pre">{o.texto || "—"}</td>
                  <td>{o.bncc.join(", ") || "—"}</td>
                  <td>{label(PRAZO_OPTS, o.prazo)}</td>
                  <td>{label(APOIO_OPTS, o.nivel_apoio)}</td>
                  <td>{label(SIT_OPTS, o.situacao)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Section>

      <Section n={4} title="Adaptações">
        <div className="two">
          <List title="De acesso — não alteram o conteúdo" items={(c.adaptacoes_acesso ?? []).map((k) => ACESSO_META[k].tt)} />
          <List title="Significativas — alteram objetivo ou conteúdo" items={(c.adaptacoes_significativas ?? []).map((k) => SIGNIF_META[k].tt)} />
        </div>
        <Text title="Critérios de avaliação" value={c.criterios_avaliacao} />
      </Section>

      <Section n={5} title="Recursos e equipe">
        <Text title="Recursos e tecnologia assistiva" value={c.recursos_assistivos} />
        <Text title="Estratégias em sala" value={c.estrategias_sala} />
        <Text title="Orientações à família" value={c.orientacoes_familia} />
      </Section>

      <Section n={6} title="Acompanhamento">
        {(c.ciclos ?? []).length === 0 ? <p className="muted">Nenhum registro de acompanhamento.</p> : (
          <table>
            <thead><tr><th>Ciclo</th><th>Data</th><th>Evolução</th><th>Objetivos</th><th>Encaminhamento</th></tr></thead>
            <tbody>
              {(c.ciclos ?? []).map((ci, i) => (
                <tr key={i}>
                  <td><b>{ci.rotulo || "—"}</b><br /><span className="muted">{ci.status === "concluido" ? "Concluído" : "Em aberto"}</span></td>
                  <td>{fmtDate(ci.data)}</td>
                  <td className="pre">
                    {ci.descricao || "—"}
                    {ci.barreiras_permanecem ? `\nBarreiras que permanecem: ${ci.barreiras_permanecem}` : ""}
                  </td>
                  <td>{ci.obj_total ? `${ci.obj_alcancados ?? 0} de ${ci.obj_total}` : "—"}</td>
                  <td>{ci.encaminhamento ? label(ENCAMINHAMENTO_OPTS, ci.encaminhamento) : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Section>

      <Section n={7} title="Equipe responsável e ciência">
        {(c.equipe ?? []).length === 0 ? <p className="muted">Nenhum participante registrado.</p> : (
          <div className="sigs">
            {(c.equipe ?? []).map((m, i) => (
              <div className="sig" key={i}>
                <div className="line" />
                <b>{m.nome || "—"}</b>
                <span>{m.funcao}</span>
                <span className="muted">{m.assinado ? `Ciência em ${fmtDate(m.assinado_em)}` : "Aguardando ciência"}</span>
              </div>
            ))}
          </div>
        )}
      </Section>

      <footer>
        Atualizado em {fmtDate(pei.updated_at)}{pei.updated_by_name ? ` por ${pei.updated_by_name}` : ""} · Impresso em {fmtDate(new Date().toISOString())}
      </footer>
    </Shell>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <main className="pei-doc">
      {children}
      <style>{`
        body { background: #e5e7eb !important; color: #111827 !important; }
        .pei-doc { max-width: 860px; margin: 24px auto; padding: 36px 40px; background: #fff; color: #111827;
          font-size: 12.5px; line-height: 1.5; box-shadow: 0 4px 24px rgba(0,0,0,.12); }
        .pei-doc .msg { text-align: center; padding: 40px 0; font-size: 15px; }
        .pei-doc .bar { display: flex; gap: 8px; justify-content: flex-end; margin-bottom: 16px; }
        .pei-doc .bar button { padding: 8px 14px; border-radius: 8px; border: 1px solid #cbd5e1; background: #f8fafc; cursor: pointer; font-size: 13px; }
        .pei-doc .bar button:first-child { background: #1b3a8f; color: #fff; border-color: #1b3a8f; }
        .pei-doc header { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; border-bottom: 3px solid #1b3a8f; padding-bottom: 12px; }
        .pei-doc .kk { font-size: 11px; text-transform: uppercase; letter-spacing: .06em; color: #1b3a8f; font-weight: 700; }
        .pei-doc h1 { font-size: 22px; font-weight: 800; margin: 2px 0; }
        .pei-doc .sub { color: #475569; }
        .pei-doc .status { border: 1px solid #1b3a8f; color: #1b3a8f; border-radius: 999px; padding: 3px 12px; font-weight: 700; white-space: nowrap; }
        .pei-doc .conf { font-size: 11px; color: #64748b; margin: 8px 0 4px; font-style: italic; }
        .pei-doc section { margin-top: 18px; break-inside: avoid-page; }
        .pei-doc h2 { font-size: 14px; font-weight: 800; color: #1b3a8f; border-bottom: 1px solid #cbd5e1; padding-bottom: 4px; margin-bottom: 8px; }
        .pei-doc h3 { font-size: 12px; font-weight: 700; margin: 10px 0 4px; }
        .pei-doc dl { display: grid; grid-template-columns: 180px 1fr; gap: 4px 12px; }
        .pei-doc dt { color: #475569; font-weight: 600; }
        .pei-doc dd { white-space: pre-wrap; }
        .pei-doc table { width: 100%; border-collapse: collapse; margin-top: 4px; }
        .pei-doc th, .pei-doc td { border: 1px solid #cbd5e1; padding: 5px 7px; text-align: left; vertical-align: top; }
        .pei-doc th { background: #f1f5f9; font-size: 11px; }
        .pei-doc tr { break-inside: avoid; }
        .pei-doc .pre { white-space: pre-wrap; }
        .pei-doc ul { margin: 0; padding-left: 18px; list-style: disc; }
        .pei-doc .two { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; }
        .pei-doc .muted { color: #64748b; }
        .pei-doc .sigs { display: grid; grid-template-columns: 1fr 1fr; gap: 28px 24px; margin-top: 24px; }
        .pei-doc .sig { display: flex; flex-direction: column; gap: 1px; break-inside: avoid; }
        .pei-doc .sig .line { border-top: 1px solid #111827; margin-bottom: 4px; }
        .pei-doc footer { margin-top: 24px; padding-top: 8px; border-top: 1px solid #e2e8f0; font-size: 10.5px; color: #64748b; }
        @media print {
          @page { size: A4; margin: 14mm; }
          body { background: #fff !important; }
          .pei-doc { margin: 0; padding: 0; max-width: none; box-shadow: none; }
          .noprint { display: none !important; }
        }
      `}</style>
    </main>
  );
}

function Section({ n, title, children }: { n: number; title: string; children: React.ReactNode }) {
  return <section><h2>{n}. {title}</h2>{children}</section>;
}

function Dl({ items }: { items: [string, string][] }) {
  return <dl>{items.map(([k, v]) => <div key={k} style={{ display: "contents" }}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>;
}

function Text({ title, value }: { title: string; value?: string }) {
  return <><h3>{title}</h3><p className="pre">{value?.trim() ? value : "—"}</p></>;
}

function List({ title, items }: { title: string; items?: string[] }) {
  return (
    <div>
      <h3>{title}</h3>
      {items && items.length ? <ul>{items.map((t, i) => <li key={i}>{t}</li>)}</ul> : <p className="muted">—</p>}
    </div>
  );
}
