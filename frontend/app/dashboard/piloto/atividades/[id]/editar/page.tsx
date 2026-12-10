"use client";

import { useParams } from "next/navigation";
import AtividadeForm from "../../AtividadeForm";

export default function EditarAtividadePage() {
  const { id } = useParams<{ id: string }>();
  return <AtividadeForm key={id} editId={id} />;
}
