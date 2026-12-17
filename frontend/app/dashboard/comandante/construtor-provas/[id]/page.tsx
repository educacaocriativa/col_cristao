import ExamEditor from "../../../_components/construtor-provas/ExamEditor";

// Editor de uma prova. Em Next 16 `params` é assíncrono.
export default async function ComandanteExamEditorPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <ExamEditor examId={id} basePath="/dashboard/comandante/construtor-provas" />;
}
