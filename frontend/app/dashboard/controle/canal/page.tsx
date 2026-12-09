"use client";

// Responsáveis usam o mesmo canal dos alunos, em modo só leitura (ver readOnly na página do cosmonauta)
import CanalPage from "../../_components/canal/CanalFeed";
import { FilhoGate, useFilho } from "../_lib/FilhoContext";

export default function ControleCanalPage() {
  const { filho } = useFilho();
  if (!filho) return <FilhoGate title="Canal da Escola" />;
  return <CanalPage />;
}
