import PeiEditor from "../../../_components/pei/PeiEditor";

// Editor do PEI de um aluno. Em Next 16 `params` é assíncrono.
export default async function NavegadorPeiEditorPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <PeiEditor studentId={id} basePath="/dashboard/navegador/pei" />;
}
