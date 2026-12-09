"use client";

import { useEffect, useRef, useState } from "react";
import { materiaisApi } from "../../_lib/api";
import { getToken } from "../../_lib/auth";

export interface MaterialItem {
  id: string;
  title: string;
  description: string | null;
  material_type: "video" | "pdf" | "link";
  vimeo_id: string | null;
  vimeo_hash?: string | null;
  file_url: string | null;
  has_file: boolean;
  file_size_bytes: number | null;
  bimester: number | null;
  subject_id: string;
  subject_name: string;
  subject_color: string | null;
  subject_icon?: string | null;
  class_name: string | null;
  creator_name: string;
  created_at: string;
  can_delete?: boolean;
}

export function formatSize(bytes: number | null): string | null {
  if (!bytes) return null;
  return bytes > 1_000_000 ? `${(bytes / 1_048_576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/** PDF enviado ao servidor: baixa com o token e mostra num iframe sem barra de download. */
function ProtectedPdf({ id }: { id: string }) {
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    let url: string | null = null;
    (async () => {
      try {
        const token = getToken();
        const res = await fetch(materiaisApi.fileUrl(id), {
          headers: token ? { Authorization: `Bearer ${token}` } : {},
        });
        if (!res.ok) {
          const body = await res.json().catch(() => null);
          throw new Error(body?.message || `Erro ${res.status} ao abrir o PDF.`);
        }
        const blob = await res.blob();
        if (cancelled) return;
        url = URL.createObjectURL(blob);
        setBlobUrl(url);
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : "Erro ao carregar PDF.");
      }
    })();
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [id]);

  if (error) {
    return <div className="flex items-center justify-center h-full text-sm" style={{ color: "#fca5a5" }}>{error}</div>;
  }
  if (!blobUrl) {
    return <div className="flex items-center justify-center h-full text-sm" style={{ color: "rgba(255,255,255,0.45)" }}>Carregando PDF…</div>;
  }
  return (
    <iframe
      src={`${blobUrl}#toolbar=0&navpanes=0&scrollbar=1`}
      className="w-full h-full"
      title="Visualizador de PDF"
      onContextMenu={(e) => e.preventDefault()}
    />
  );
}

/** Modal que abre uma videoaula (Vimeo) ou um PDF. */
export default function MaterialViewer({ material, onClose }: { material: MaterialItem; onClose: () => void }) {
  const pressedOnBackdrop = useRef(false);
  const isVideo = material.material_type === "video";

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ background: "rgba(0,0,0,0.8)", backdropFilter: "blur(8px)" }}
      onMouseDown={(e) => { pressedOnBackdrop.current = e.target === e.currentTarget; }}
      onClick={(e) => { if (pressedOnBackdrop.current && e.target === e.currentTarget) onClose(); }}
    >
      <div
        className="w-full max-w-4xl rounded-3xl overflow-hidden flex flex-col"
        style={{ background: "#0d1a3a", border: "1px solid rgba(255,255,255,0.1)", height: isVideo ? "auto" : "88vh" }}
      >
        <div className="flex items-center gap-3 px-5 py-4" style={{ borderBottom: "1px solid rgba(255,255,255,0.08)" }}>
          <span className="text-2xl">{isVideo ? "🎬" : "📄"}</span>
          <div className="flex-1 min-w-0">
            <p className="text-xs font-semibold" style={{ color: material.subject_color || "#f0c040" }}>
              {material.subject_name}{material.bimester ? ` · ${material.bimester}º Bimestre` : ""}
            </p>
            <h2 className="text-base font-bold text-white truncate">{material.title}</h2>
          </div>
          <button onClick={onClose} className="w-8 h-8 rounded-xl flex items-center justify-center shrink-0"
            style={{ background: "rgba(255,255,255,0.08)", color: "rgba(255,255,255,0.6)" }}>✕</button>
        </div>

        {material.description && (
          <p className="px-5 pt-3 text-sm" style={{ color: "rgba(255,255,255,0.6)" }}>{material.description}</p>
        )}

        {isVideo && material.vimeo_id && (
          <div className="p-5">
            <div className="rounded-2xl overflow-hidden" style={{ paddingTop: "56.25%", position: "relative" }}>
              <iframe className="absolute inset-0 w-full h-full"
                src={`https://player.vimeo.com/video/${material.vimeo_id}${material.vimeo_hash ? `?h=${material.vimeo_hash}` : ""}`}
                allow="autoplay; fullscreen; picture-in-picture" allowFullScreen title={material.title} />
            </div>
          </div>
        )}

        {!isVideo && (
          <div className="flex-1 min-h-0 p-3">
            {material.has_file ? (
              <ProtectedPdf id={material.id} />
            ) : material.file_url ? (
              <div className="flex flex-col items-center justify-center h-full gap-3 text-center">
                <span className="text-5xl">🔗</span>
                <p className="text-sm" style={{ color: "rgba(255,255,255,0.6)" }}>Este material está em um link externo.</p>
                <a href={material.file_url} target="_blank" rel="noreferrer noopener"
                  className="px-5 py-2.5 rounded-xl text-sm font-bold"
                  style={{ background: "rgba(240,192,64,0.15)", color: "#f0c040", border: "1px solid rgba(240,192,64,0.3)" }}>
                  Abrir documento ↗
                </a>
              </div>
            ) : (
              <div className="flex items-center justify-center h-full text-sm" style={{ color: "rgba(255,255,255,0.45)" }}>
                Arquivo indisponível.
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
