"use client";

import { useState } from "react";
import { schoolsApi } from "../../_lib/api";
import { getStoredUser } from "../../_lib/auth";
import { useQuery } from "../../_lib/useQuery";
import LoadError from "./LoadError";

interface School { id: string; name: string; }

/**
 * O Admin geral não pertence a uma unidade: nas telas iniciais da unidade/coordenação
 * ele escolhe qual unidade quer ver. Para os demais perfis, `params` fica indefinido
 * (o backend usa a unidade do próprio usuário).
 */
export function useSuperSchool() {
  const isSuper = getStoredUser()?.role === "super_admin";
  const { data: schools, error, refetch } = useQuery<School[]>(isSuper ? () => schoolsApi.list() as Promise<School[]> : null, [isSuper]);
  const [picked, setPicked] = useState("");
  const schoolId = picked || schools?.[0]?.id || "";
  // null = Admin geral ainda sem unidade carregada (não buscar)
  const params: Record<string, string> | undefined | null = !isSuper ? undefined : schoolId ? { school_id: schoolId } : null;
  return { isSuper, schools: schools ?? [], schoolId, setSchoolId: setPicked, params, error, retry: refetch };
}

export function SuperSchoolPicker({ schools, value, onChange, error, onRetry }: {
  schools: School[]; value: string; onChange: (id: string) => void; error: string | null; onRetry: () => void;
}) {
  if (error) return <LoadError compact error={error} onRetry={onRetry} />;
  return (
    <div className="flex items-center gap-3 px-4 py-3 rounded-2xl flex-wrap"
      style={{ background: "rgba(240,192,64,0.06)", border: "1px solid rgba(240,192,64,0.2)" }}>
      <span className="text-sm" style={{ color: "#f0c040" }}>🌌 Você está como Admin geral. Unidade:</span>
      <select value={value} onChange={(e) => onChange(e.target.value)}
        className="px-3 py-2 rounded-xl text-sm text-white outline-none"
        style={{ background: "rgba(255,255,255,0.06)", border: "1px solid rgba(255,255,255,0.1)" }}>
        {schools.map((s) => <option key={s.id} value={s.id} style={{ background: "#0a1638" }}>{s.name}</option>)}
      </select>
    </div>
  );
}
