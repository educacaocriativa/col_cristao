/**
 * Interpreta o que o professor colou: só o número, o link público
 * (vimeo.com/123), o link de vídeo não listado (vimeo.com/123/abc123def)
 * ou o link do player (player.vimeo.com/video/123?h=abc123def).
 * Vídeos não listados só tocam com a chave (`hash`).
 */
export interface VimeoRef { id: string; hash: string | null }

const ID_RE = /^\d{4,15}$/;
const HASH_RE = /^[0-9a-f]{6,20}$/i;

export function parseVimeo(input: unknown): VimeoRef | null {
  const raw = typeof input === 'string' ? input.trim() : '';
  if (!raw) return null;
  if (ID_RE.test(raw)) return { id: raw, hash: null };

  let url: URL;
  try {
    url = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase();
  if (host !== 'vimeo.com' && !host.endsWith('.vimeo.com')) return null;

  const parts = url.pathname.split('/').filter(Boolean);
  const idx = parts.findIndex((p) => ID_RE.test(p));
  if (idx < 0) return null;
  const id = parts[idx];
  const next = parts[idx + 1];
  const qh = url.searchParams.get('h');
  const hash = next && HASH_RE.test(next) ? next : qh && HASH_RE.test(qh) ? qh : null;
  return { id, hash };
}

/** Link canônico guardado em `vimeo_url` (mantém a chave dos não listados). */
export function vimeoCanonicalUrl(ref: VimeoRef): string {
  return ref.hash ? `https://vimeo.com/${ref.id}/${ref.hash}` : `https://vimeo.com/${ref.id}`;
}

/** Recupera a chave a partir do link guardado. */
export function vimeoHashFromUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  return parseVimeo(url)?.hash ?? null;
}
