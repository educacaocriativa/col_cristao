"use client";

import { Suspense, useEffect, useState } from "react";
import { useParams, useSearchParams } from "next/navigation";
import { construtorProvasApi } from "../../_lib/api";
import { normalizeQuestion, type ExamDetail } from "../../_lib/construtorProvas";
import { ExamSheet, PrintShell } from "../ExamSheet";

// Prova para imprimir / salvar em PDF. Fica fora do painel para sair só a folha.
// ?gabarito=1 → versão do professor. Versão adaptada só abre depois de revisada;
// com a aprovação ligada na unidade, só depois de aprovada.

export default function ProvaImprimirPage() {
  return <Suspense fallback={<PrintShell><p className="msg">Carregando a prova…</p></PrintShell>}><Prova /></Suspense>;
}

function Prova() {
  const params = useParams<{ id: string }>();
  const id = params?.id ?? "";
  const gab = useSearchParams()?.get("gabarito") === "1";
  const [exam, setExam] = useState<ExamDetail | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!id) return;
    let alive = true;
    construtorProvasApi.printable(id)
      .then((e) => { if (alive) setExam({ ...e, questions: (e.questions ?? []).map(normalizeQuestion) }); })
      .catch((e) => { if (alive) setError(e instanceof Error ? e.message : "Não foi possível carregar a prova."); });
    return () => { alive = false; };
  }, [id]);

  useEffect(() => {
    if (!exam) return;
    document.title = `${gab ? "Gabarito — " : ""}${exam.title}`;
    const t = window.setTimeout(() => window.print(), 600);
    return () => window.clearTimeout(t);
  }, [exam, gab]);

  if (error) return <PrintShell><p className="msg">{error}</p></PrintShell>;
  if (!exam) return <PrintShell><p className="msg">Carregando a prova…</p></PrintShell>;

  return (
    <PrintShell>
      <div className="noprint bar">
        <button type="button" className="primary" onClick={() => window.print()}>Imprimir / salvar em PDF</button>
        <a href={gab ? `?` : `?gabarito=1`}>{gab ? "Ver folha do aluno" : "Ver gabarito"}</a>
        <button type="button" onClick={() => window.close()}>Fechar</button>
      </div>
      <ExamSheet exam={exam} gab={gab} />
    </PrintShell>
  );
}
