"use client";

import { Suspense, useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { construtorProvasApi } from "../../_lib/api";
import { normalizeQuestion, type ExamDetail, type ExamPackage } from "../../_lib/construtorProvas";
import { ExamSheet, PrintShell } from "../../prova-imprimir/ExamSheet";

// Pacote da turma: uma prova por aluno ativo (ordem alfabética), com o nome no
// cabeçalho; quem tem versão adaptada revisada recebe a adaptada. No fim, o
// gabarito da prova original e o de cada versão adaptada usada.

export default function ProvaPacotePage() {
  return <Suspense fallback={<PrintShell><p className="msg">Montando o pacote…</p></PrintShell>}><Pacote /></Suspense>;
}

const norm = (e: ExamDetail): ExamDetail => ({ ...e, questions: (e.questions ?? []).map(normalizeQuestion) });

function Pacote() {
  const params = useParams<{ id: string }>();
  const id = params?.id ?? "";
  const [pkg, setPkg] = useState<ExamPackage | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!id) return;
    let alive = true;
    construtorProvasApi.classPackage(id)
      .then((p) => { if (alive) setPkg({ ...p, exam: norm(p.exam), adapted: p.adapted.map(norm) }); })
      .catch((e) => { if (alive) setError(e instanceof Error ? e.message : "Não foi possível montar o pacote."); });
    return () => { alive = false; };
  }, [id]);

  const warnings = pkg?.students.filter((s) => s.warning) ?? [];
  useEffect(() => {
    if (!pkg) return;
    document.title = `Pacote — ${pkg.exam.title}${pkg.exam.class_name ? ` — ${pkg.exam.class_name}` : ""}`;
    // Com aviso, deixa a pessoa ler antes de imprimir.
    if (warnings.length) return;
    const t = window.setTimeout(() => window.print(), 800);
    return () => window.clearTimeout(t);
  }, [pkg, warnings.length]);

  if (error) return <PrintShell><p className="msg">{error}</p></PrintShell>;
  if (!pkg) return <PrintShell><p className="msg">Montando o pacote…</p></PrintShell>;

  const byId = new Map(pkg.adapted.map((a) => [a.id, a]));
  const nAdapted = pkg.students.filter((s) => s.adapted_id).length;

  return (
    <PrintShell>
      <div className="noprint bar">
        <span className="info">
          <b>Pacote da turma {pkg.exam.class_name ?? ""}</b> — {pkg.students.length} aluno{pkg.students.length === 1 ? "" : "s"}
          {nAdapted ? ` (${nAdapted} com versão adaptada)` : ""} + {1 + pkg.adapted.length} gabarito{pkg.adapted.length ? "s" : ""}
        </span>
        <button type="button" className="primary" onClick={() => window.print()}>Imprimir / salvar em PDF</button>
        <button type="button" onClick={() => window.close()}>Fechar</button>
      </div>
      {warnings.length > 0 && (
        <div className="noprint warn" role="alert">
          <b>Confira antes de imprimir:</b>
          <ul>{warnings.map((s) => <li key={s.id}>{s.name}: {s.warning}.</li>)}</ul>
        </div>
      )}

      {pkg.students.map((s) => {
        const a = s.adapted_id ? byId.get(s.adapted_id) : undefined;
        return <ExamSheet key={s.id} exam={a ?? pkg.exam} gab={false} studentName={s.name} />;
      })}
      <ExamSheet exam={pkg.exam} gab />
      {pkg.adapted.map((a) => <ExamSheet key={a.id} exam={a} gab />)}
    </PrintShell>
  );
}
