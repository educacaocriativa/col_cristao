"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { isDemoUser } from "../../../_lib/auth";
import { useStoredUser } from "../../../_lib/useStoredUser";
import { socialApi } from "../../../_lib/api";
import LoadError from "../LoadError";
import { notify } from "@/app/_lib/notify";

/* ── Paleta de perfis ─────────────────────────────────────── */
const ROLE_COLOR: Record<string, string> = {
  professor: "#f0c040", pedagogico: "#a78bfa",
  admin: "#f87171",     aluno: "#60a5fa", super_admin: "#f87171",
};
const ROLE_LABEL: Record<string, string> = {
  professor: "Professor", pedagogico: "Pedagógico",
  admin: "Direção",       aluno: "Aluno", super_admin: "Direção",
};

/* ── Helpers ─────────────────────────────────────────────── */
function initials(name: string) {
  const p = name.trim().split(" ");
  return ((p[0]?.[0] ?? "") + (p[1]?.[0] ?? "")).toUpperCase();
}
function timeAgo(d: string) {
  const s = Math.max(0, Math.floor((Date.now() - new Date(d).getTime()) / 1000));
  if (s < 60)  return "agora";
  if (s < 3600) return `${Math.floor(s / 60)}min`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  return `${Math.floor(s / 86400)}d`;
}
const PAGE = 50; // publicações por vez ("Carregar mais")
const errMsg = (e: unknown, fallback: string) => (e instanceof Error ? e.message : fallback);

/* ── Tipos ───────────────────────────────────────────────── */
interface ApiComment { id: string; content: string; status?: string; author_id?: string; author_name: string; created_at: string }
interface ApiPost {
  id: string; class_id?: string; class_name?: string; content: string; status: string; rejection_reason?: string | null;
  likes_count: number; liked_by_me?: boolean; created_at: string;
  author_id: string; author_name: string; author_role: string;
  comments: ApiComment[];
}
interface CanalInfo { classes: { id: string; full_name: string }[]; canModerate: boolean; readOnly: boolean }
interface Queue {
  posts: { id: string; content: string; created_at: string; class_name: string; author_name: string }[];
  comments: { id: string; content: string; created_at: string; post_content: string; class_name: string; author_name: string }[];
}

/* ── Stories de exemplo (só na demonstração) ──────────────── */
const MOCK_STORIES = [
  { id: "s1", name: "Matemática", initial: "M", color: "#6366f1" },
  { id: "s2", name: "Português",  initial: "P", color: "#ec4899" },
  { id: "s3", name: "Ciências",   initial: "C", color: "#10b981" },
  { id: "s4", name: "História",   initial: "H", color: "#f59e0b" },
];

/* ── Modal de nova publicação ─────────────────────────────── */
function NewPostModal({ me, classes, defaultClassId, onClose, onPost }: {
  me: { name: string; role: string };
  classes: CanalInfo["classes"];
  defaultClassId: string;
  onClose: () => void;
  onPost: (content: string, classId: string) => Promise<boolean>;
}) {
  const [tab, setTab] = useState<"texto" | "video">("texto");
  const [text, setText] = useState("");
  const [videoUrl, setVideoUrl] = useState("");
  const [classId, setClassId] = useState(defaultClassId || (classes.length === 1 ? classes[0].id : ""));
  const [sending, setSending] = useState(false);

  const content = tab === "video" && videoUrl.trim() ? `📹 ${videoUrl.trim()}\n\n${text}`.trim() : text.trim();
  const canSend = !!content && !!classId && !sending;

  async function submit() {
    if (!canSend) return;
    setSending(true);
    const ok = await onPost(content, classId);
    setSending(false);
    if (ok) onClose();
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 modal-backdrop">
      <div className="w-full max-w-lg rounded-3xl overflow-hidden"
        style={{ background: "#0d1f4a", border: "1px solid rgba(255,255,255,0.1)" }}>
        <div className="flex items-center justify-between px-5 py-4" style={{ borderBottom: "1px solid rgba(255,255,255,0.07)" }}>
          <button onClick={onClose} className="text-sm" style={{ color: "rgba(255,255,255,0.5)" }}>Cancelar</button>
          <p className="text-sm font-bold text-white">Nova Publicação</p>
          <button onClick={submit} disabled={!canSend} className="text-sm font-bold"
            style={{ color: canSend ? "#60a5fa" : "rgba(96,165,250,0.3)" }}>
            {sending ? "Enviando…" : "Publicar"}
          </button>
        </div>

        <div className="flex border-b" style={{ borderColor: "rgba(255,255,255,0.07)" }}>
          {(["texto", "video"] as const).map((t) => (
            <button key={t} onClick={() => setTab(t)} className="flex-1 py-3 text-xs font-semibold"
              style={{ color: tab === t ? "#f0c040" : "rgba(255,255,255,0.4)", borderBottom: tab === t ? "2px solid #f0c040" : "2px solid transparent" }}>
              {t === "texto" ? "📝 Texto" : "📹 Vídeo"}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-3 px-5 pt-4">
          <div className="w-10 h-10 rounded-full flex items-center justify-center text-sm font-bold"
            style={{ background: `${ROLE_COLOR[me.role] ?? "#60a5fa"}25`, color: ROLE_COLOR[me.role] ?? "#60a5fa" }}>
            {initials(me.name)}
          </div>
          <div className="flex-1">
            <p className="text-sm font-semibold text-white">{me.name}</p>
            <p className="text-xs" style={{ color: "rgba(255,255,255,0.4)" }}>{ROLE_LABEL[me.role] ?? me.role}</p>
          </div>
        </div>

        <div className="px-5 py-4 space-y-3">
          {/* Turma da publicação */}
          {classes.length === 0 ? (
            <p className="text-xs px-3 py-2 rounded-xl" style={{ background: "rgba(248,113,113,0.1)", color: "#f87171" }}>
              Você não está em nenhuma turma, então não há onde publicar.
            </p>
          ) : classes.length === 1 ? (
            <p className="text-xs" style={{ color: "rgba(255,255,255,0.5)" }}>Turma: <strong className="text-white">{classes[0].full_name}</strong></p>
          ) : (
            <select value={classId} onChange={(e) => setClassId(e.target.value)}
              className="w-full px-4 py-3 rounded-xl text-sm text-white outline-none"
              style={{ background: "rgba(255,255,255,0.06)", border: `1px solid ${classId ? "rgba(255,255,255,0.1)" : "rgba(240,192,64,0.5)"}` }}>
              <option value="" style={{ background: "#0d1f4a" }}>Escolha a turma…</option>
              {classes.map((c) => <option key={c.id} value={c.id} style={{ background: "#0d1f4a" }}>{c.full_name}</option>)}
            </select>
          )}
          {tab === "video" && (
            <input type="text" placeholder="URL do vídeo (YouTube, Vimeo...)" value={videoUrl}
              onChange={(e) => setVideoUrl(e.target.value)}
              className="w-full px-4 py-3 rounded-xl text-sm text-white placeholder-white/30 outline-none"
              style={{ background: "rgba(255,255,255,0.06)", border: "1px solid rgba(255,255,255,0.1)" }} />
          )}
          <textarea placeholder={tab === "video" ? "Legenda do vídeo..." : "Escreva algo para a turma..."}
            value={text} onChange={(e) => setText(e.target.value)} rows={4} maxLength={2000} autoFocus
            className="w-full px-4 py-3 rounded-xl text-sm text-white placeholder-white/30 outline-none resize-none"
            style={{ background: "rgba(255,255,255,0.06)", border: "1px solid rgba(255,255,255,0.1)" }} />
        </div>

        <div className="px-5 pb-5">
          <p className="text-xs" style={{ color: "rgba(255,255,255,0.3)" }}>
            {me.role === "aluno"
              ? "Sua publicação aparece para a turma depois que o professor aprovar."
              : "Publicações da equipe aparecem na hora para a turma."}
          </p>
        </div>
      </div>
    </div>
  );
}

/* ── Card de publicação ───────────────────────────────────── */
function PostCard({ post, meId, readOnly, canDelete, isStaff, showClass, onLike, onComment, onDelete, onDeleteComment }: {
  post: ApiPost;
  meId: string;
  readOnly: boolean;
  canDelete: boolean;
  isStaff: boolean;
  showClass: boolean;
  onLike: (id: string) => void;
  onComment: (id: string, text: string) => Promise<boolean>;
  onDelete: (id: string) => void;
  onDeleteComment: (postId: string, id: string) => void;
}) {
  const [commentText, setCommentText] = useState("");
  const [showComments, setShowComments] = useState(false);
  const roleColor = ROLE_COLOR[post.author_role] ?? "#60a5fa";
  const approved = post.status === "approved";
  const interactive = approved && !readOnly;

  const videoMatch = post.content.match(/📹\s*(https?:\/\/\S+)/);
  const textContent = videoMatch ? post.content.replace(/📹\s*https?:\/\/\S+\n?/, "").trim() : post.content;

  async function sendComment() {
    if (!commentText.trim()) return;
    if (await onComment(post.id, commentText)) setCommentText("");
  }

  return (
    <div className="rounded-2xl overflow-hidden"
      style={{ background: "rgba(255,255,255,0.03)", border: `1px solid ${approved ? "rgba(255,255,255,0.07)" : "rgba(251,191,36,0.25)"}` }}>
      <div className="flex items-center gap-3 px-4 pt-4 pb-3">
        <div className="w-10 h-10 rounded-full flex items-center justify-center text-sm font-bold shrink-0"
          style={{ background: `${roleColor}20`, color: roleColor, outline: `2px solid ${roleColor}` }}>
          {initials(post.author_name)}
        </div>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-sm font-semibold text-white">{post.author_name}</span>
            <span className="text-xs px-2 py-0.5 rounded-full" style={{ background: `${roleColor}15`, color: roleColor }}>
              {ROLE_LABEL[post.author_role] ?? post.author_role}
            </span>
            {post.status === "pending" && (
              <span className="text-xs px-2 py-0.5 rounded-full" style={{ background: "rgba(251,191,36,0.12)", color: "#fbbf24" }}>
                ⏳ aguardando aprovação
              </span>
            )}
            {post.status === "rejected" && (
              <span className="text-xs px-2 py-0.5 rounded-full" style={{ background: "rgba(248,113,113,0.12)", color: "#f87171" }}>
                ✖ recusada{post.rejection_reason ? `: ${post.rejection_reason}` : ""}
              </span>
            )}
          </div>
          <p className="text-xs" style={{ color: "rgba(255,255,255,0.3)" }}>
            {timeAgo(post.created_at)}{showClass && post.class_name ? ` · ${post.class_name}` : ""}
          </p>
        </div>
        {canDelete && (
          <button onClick={() => onDelete(post.id)} title="Excluir publicação"
            className="w-8 h-8 rounded-xl flex items-center justify-center text-sm"
            style={{ color: "rgba(248,113,113,0.6)" }}>
            🗑️
          </button>
        )}
      </div>

      {videoMatch && (
        <div className="mx-4 mb-3 rounded-xl flex items-center gap-3 px-4 py-3"
          style={{ background: "rgba(96,165,250,0.08)", border: "1px solid rgba(96,165,250,0.2)" }}>
          <span className="text-2xl">📹</span>
          <div className="flex-1 min-w-0">
            <p className="text-xs font-semibold" style={{ color: "#60a5fa" }}>Vídeo compartilhado</p>
            <a href={videoMatch[1]} target="_blank" rel="noopener noreferrer" className="text-xs truncate block hover:underline"
              style={{ color: "rgba(255,255,255,0.5)" }}>{videoMatch[1]}</a>
          </div>
          <a href={videoMatch[1]} target="_blank" rel="noopener noreferrer" className="text-xs px-3 py-1.5 rounded-lg font-semibold shrink-0"
            style={{ background: "rgba(96,165,250,0.15)", color: "#60a5fa" }}>Assistir ▶</a>
        </div>
      )}

      {textContent && (
        <p className="px-4 pb-3 text-sm leading-relaxed whitespace-pre-line" style={{ color: "rgba(255,255,255,0.85)" }}>{textContent}</p>
      )}

      {approved && (
        <div className="px-4 py-2 flex items-center gap-4" style={{ borderTop: "1px solid rgba(255,255,255,0.05)" }}>
          <button onClick={() => { if (interactive) onLike(post.id); }} disabled={!interactive}
            className="flex items-center gap-1.5 text-sm font-semibold"
            style={{ color: post.liked_by_me ? "#f87171" : "rgba(255,255,255,0.45)", cursor: interactive ? "pointer" : "default" }}
            title={interactive ? (post.liked_by_me ? "Descurtir" : "Curtir") : undefined}>
            <span className="text-xl">{post.liked_by_me ? "❤️" : "🤍"}</span>
            <span className="text-xs">{post.likes_count}</span>
          </button>
          <button onClick={() => setShowComments((v) => !v)} className="flex items-center gap-1.5 text-sm"
            style={{ color: showComments ? "#60a5fa" : "rgba(255,255,255,0.45)" }}>
            <span className="text-xl">💬</span>
            <span className="text-xs">{post.comments.length}</span>
          </button>
        </div>
      )}

      {approved && showComments && (
        <div style={{ borderTop: "1px solid rgba(255,255,255,0.05)" }}>
          {post.comments.length > 0 && (
            <div className="px-4 py-3 space-y-3">
              {post.comments.map((c) => (
                <div key={c.id} className="flex items-start gap-2">
                  <div className="w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold shrink-0"
                    style={{ background: "rgba(96,165,250,0.15)", color: "#60a5fa" }}>{initials(c.author_name)}</div>
                  <div className="flex-1 px-3 py-2 rounded-2xl text-xs" style={{ background: "rgba(255,255,255,0.05)" }}>
                    <span className="font-bold text-white">{c.author_name} </span>
                    <span style={{ color: "rgba(255,255,255,0.75)" }}>{c.content}</span>
                    <p className="mt-1 text-xs" style={{ color: "rgba(255,255,255,0.25)" }}>
                      {timeAgo(c.created_at)}
                      {c.status === "pending" && c.author_id === meId && <span style={{ color: "#fbbf24" }}> · ⏳ aguardando aprovação</span>}
                      {c.status === "rejected" && c.author_id === meId && <span style={{ color: "#f87171" }}> · ✖ recusado</span>}
                    </p>
                  </div>
                  {!readOnly && (isStaff || c.author_id === meId) && (
                    <button onClick={() => onDeleteComment(post.id, c.id)} title="Excluir comentário" aria-label={`Excluir comentário de ${c.author_name}`}
                      className="w-7 h-7 rounded-lg flex items-center justify-center text-xs shrink-0"
                      style={{ color: "rgba(248,113,113,0.6)" }}>
                      🗑️
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
          {!readOnly && (
            <div className="flex items-center gap-2 px-4 pb-4 pt-1">
              <input type="text" placeholder="Adicionar um comentário..." value={commentText} maxLength={2000}
                onChange={(e) => setCommentText(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter") sendComment(); }}
                className="flex-1 px-3 py-2 rounded-full bg-transparent text-xs text-white placeholder-white/30 outline-none"
                style={{ background: "rgba(255,255,255,0.06)", border: "1px solid rgba(255,255,255,0.1)" }} />
              {commentText.trim() && (
                <button onClick={sendComment} className="text-xs font-bold" style={{ color: "#60a5fa" }}>Enviar</button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/* ── Fila de moderação (equipe) ───────────────────────────── */
function ModerationQueue({ queue, onDecide }: {
  queue: Queue;
  onDecide: (kind: "post" | "comment", id: string, status: "approved" | "rejected") => void;
}) {
  const empty = !queue.posts.length && !queue.comments.length;
  const btn = (bg: string, color: string) => ({ background: bg, color });
  if (empty) {
    return (
      <div className="flex flex-col items-center justify-center py-16 gap-2 text-center px-8">
        <span className="text-4xl">✅</span>
        <p className="text-sm font-semibold text-white">Nada aguardando aprovação.</p>
      </div>
    );
  }
  return (
    <div className="px-4 py-4 space-y-4">
      {queue.posts.length > 0 && (
        <div className="space-y-2">
          <p className="text-xs font-semibold uppercase tracking-widest" style={{ color: "rgba(255,255,255,0.35)" }}>Publicações</p>
          {queue.posts.map((p) => (
            <div key={p.id} className="rounded-2xl px-4 py-3 space-y-2" style={{ background: "rgba(255,255,255,0.03)", border: "1px solid rgba(251,191,36,0.2)" }}>
              <p className="text-xs" style={{ color: "rgba(255,255,255,0.45)" }}>
                <strong className="text-white">{p.author_name}</strong> · {p.class_name} · {timeAgo(p.created_at)}
              </p>
              <p className="text-sm whitespace-pre-line" style={{ color: "rgba(255,255,255,0.85)" }}>{p.content}</p>
              <div className="flex gap-2">
                <button onClick={() => onDecide("post", p.id, "approved")} className="px-3 py-1.5 rounded-lg text-xs font-bold" style={btn("rgba(52,211,153,0.15)", "#34d399")}>✅ Aprovar</button>
                <button onClick={() => onDecide("post", p.id, "rejected")} className="px-3 py-1.5 rounded-lg text-xs font-bold" style={btn("rgba(248,113,113,0.12)", "#f87171")}>❌ Recusar</button>
              </div>
            </div>
          ))}
        </div>
      )}
      {queue.comments.length > 0 && (
        <div className="space-y-2">
          <p className="text-xs font-semibold uppercase tracking-widest" style={{ color: "rgba(255,255,255,0.35)" }}>Comentários</p>
          {queue.comments.map((c) => (
            <div key={c.id} className="rounded-2xl px-4 py-3 space-y-2" style={{ background: "rgba(255,255,255,0.03)", border: "1px solid rgba(251,191,36,0.2)" }}>
              <p className="text-xs" style={{ color: "rgba(255,255,255,0.45)" }}>
                <strong className="text-white">{c.author_name}</strong> · {c.class_name} · {timeAgo(c.created_at)}
              </p>
              <p className="text-xs truncate" style={{ color: "rgba(255,255,255,0.35)" }}>Em: “{c.post_content}”</p>
              <p className="text-sm" style={{ color: "rgba(255,255,255,0.85)" }}>{c.content}</p>
              <div className="flex gap-2">
                <button onClick={() => onDecide("comment", c.id, "approved")} className="px-3 py-1.5 rounded-lg text-xs font-bold" style={btn("rgba(52,211,153,0.15)", "#34d399")}>✅ Aprovar</button>
                <button onClick={() => onDecide("comment", c.id, "rejected")} className="px-3 py-1.5 rounded-lg text-xs font-bold" style={btn("rgba(248,113,113,0.12)", "#f87171")}>❌ Recusar</button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/* ── Página ───────────────────────────────────────────────── */
export default function CanalFeed() {
  const { user: storedUser } = useStoredUser();
  const me = useMemo(
    () => (storedUser ? { id: storedUser.id, name: storedUser.name, role: storedUser.role } : null),
    [storedUser],
  );
  const demo = isDemoUser(storedUser);
  const [info, setInfo] = useState<CanalInfo>({ classes: [], canModerate: false, readOnly: false });
  const [classFilter, setClassFilter] = useState("");
  const [posts, setPosts] = useState<ApiPost[]>([]);
  const [loading, setLoading] = useState(true);
  const [postsError, setPostsError] = useState<string | null>(null);
  const [infoError, setInfoError] = useState<string | null>(null);
  const [queueError, setQueueError] = useState<string | null>(null);
  const [tab, setTab] = useState<"feed" | "moderacao">("feed");
  const [queue, setQueue] = useState<Queue>({ posts: [], comments: [] });
  const [showNewPost, setShowNewPost] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const readOnly = info.readOnly || me?.role === "pais";
  const isStaff = ["professor", "pedagogico", "admin", "super_admin"].includes(me?.role ?? "");

  const loadInfo = useCallback(() => {
    socialApi.turmas()
      .then((d) => { setInfo(d as CanalInfo); setInfoError(null); })
      .catch((e) => setInfoError(errMsg(e, "Erro desconhecido.")));
  }, []);
  useEffect(() => { loadInfo(); }, [loadInfo]);

  const filterParams = useMemo(() => (classFilter ? { class_id: classFilter } : undefined), [classFilter]);

  const [limit, setLimit] = useState(PAGE);
  const [loadingMore, setLoadingMore] = useState(false);
  const request = useRef(0); // só a busca mais recente vale (o filtro pode mudar no meio)

  /** Busca de novo a lista, com as publicações antigas que já tinham sido carregadas. */
  const loadPosts = useCallback(async () => {
    const n = ++request.current;
    try {
      const d = await socialApi.getPosts({ ...filterParams, limit: String(limit) });
      if (n === request.current) { setPosts(d as ApiPost[]); setPostsError(null); }
    } catch (e) { if (n === request.current) setPostsError(errMsg(e, "Erro desconhecido.")); }
    finally { if (n === request.current) setLoading(false); }
  }, [filterParams, limit]);

  async function loadMore() {
    const n = ++request.current;
    const next = limit + PAGE;
    setLoadingMore(true);
    try {
      const d = await socialApi.getPosts({ ...filterParams, limit: String(next) });
      if (n === request.current) { setPosts(d as ApiPost[]); setLimit(next); }
    } catch (e) {
      if (n === request.current) notify(errMsg(e, "Não foi possível carregar mais publicações."));
    } finally { setLoadingMore(false); }
  }

  const loadQueue = useCallback(async () => {
    if (!info.canModerate) return;
    try {
      const q = await socialApi.moderacao(filterParams);
      setQueue(q as Queue);
      setQueueError(null);
    } catch (e) { setQueueError(errMsg(e, "Erro desconhecido.")); }
  }, [filterParams, info.canModerate]);

  // Trocou a turma do filtro: mostra "carregando" até a nova lista chegar.
  const [loadedFilter, setLoadedFilter] = useState(classFilter);
  if (loadedFilter !== classFilter) { setLoadedFilter(classFilter); setLoading(true); setLimit(PAGE); }

  // Carga inicial e ao trocar o filtro (o estado só muda quando a resposta chega).
  useEffect(() => {
    let alive = true;
    const n = ++request.current;
    const current = () => alive && n === request.current;
    socialApi.getPosts(filterParams)
      .then((d) => { if (current()) { setPosts(d as ApiPost[]); setPostsError(null); } })
      .catch((e) => { if (current()) setPostsError(errMsg(e, "Erro desconhecido.")); })
      .finally(() => { if (current()) setLoading(false); });
    return () => { alive = false; };
  }, [filterParams]);
  useEffect(() => {
    if (!info.canModerate) return;
    let alive = true;
    socialApi.moderacao(filterParams)
      .then((q) => { if (alive) { setQueue(q as Queue); setQueueError(null); } })
      .catch((e) => { if (alive) setQueueError(errMsg(e, "Erro desconhecido.")); });
    return () => { alive = false; };
  }, [filterParams, info.canModerate]);

  function flash(msg: string) {
    setToast(msg);
    window.setTimeout(() => setToast(null), 4500);
  }

  async function handlePost(content: string, classId: string): Promise<boolean> {
    try {
      const r = await socialApi.createPost({ content, class_id: classId }) as { message?: string };
      if (r?.message) flash(r.message);
      await loadPosts();
      return true;
    } catch (e) {
      if (!(e instanceof Error && e.message === "DEMO_READONLY")) notify(errMsg(e, "Erro ao publicar."));
      return false;
    }
  }

  async function toggleLike(id: string) {
    try {
      const r = await socialApi.like(id) as { liked: boolean; likes_count: number };
      setPosts((p) => p.map((x) => (x.id === id ? { ...x, liked_by_me: r.liked, likes_count: r.likes_count } : x)));
    } catch (e) {
      if (!(e instanceof Error && e.message === "DEMO_READONLY")) notify(errMsg(e, "Erro ao curtir."));
    }
  }

  async function handleComment(postId: string, text: string): Promise<boolean> {
    try {
      const r = await socialApi.comment(postId, { content: text.trim() }) as { message?: string; status?: string };
      if (r?.status === "pending" && r.message) flash(r.message);
      await loadPosts();
      return true;
    } catch (e) {
      if (!(e instanceof Error && e.message === "DEMO_READONLY")) notify(errMsg(e, "Erro ao comentar."));
      return false;
    }
  }

  async function handleDelete(id: string) {
    if (!confirm("Excluir esta publicação? Os comentários dela também serão apagados.")) return;
    try {
      await socialApi.deletePost(id);
      setPosts((p) => p.filter((x) => x.id !== id));
    } catch (e) {
      if (!(e instanceof Error && e.message === "DEMO_READONLY")) notify(errMsg(e, "Erro ao excluir."));
    }
  }

  async function handleDeleteComment(postId: string, id: string) {
    if (!confirm("Excluir este comentário?")) return;
    try {
      await socialApi.deleteComment(id);
      setPosts((p) => p.map((x) => (x.id === postId ? { ...x, comments: x.comments.filter((c) => c.id !== id) } : x)));
    } catch (e) {
      if (!(e instanceof Error && e.message === "DEMO_READONLY")) notify(errMsg(e, "Erro ao excluir."));
    }
  }

  async function decide(kind: "post" | "comment", id: string, status: "approved" | "rejected") {
    let reason: string | null = null;
    if (status === "rejected" && kind === "comment") {
      if (!confirm("Recusar este comentário? Ele não aparece para a turma.")) return;
    } else if (status === "rejected") {
      reason = prompt("Motivo da recusa (opcional — o aluno verá):", "");
      if (reason === null) return; // cancelou
    }
    try {
      if (kind === "post") await socialApi.moderar(id, { status, reason });
      else await socialApi.moderarComentario(id, { status });
      await Promise.all([loadQueue(), loadPosts()]);
    } catch (e) {
      notify(errMsg(e, "Erro ao moderar."));
    }
  }

  const pendingCount = queue.posts.length + queue.comments.length;
  const canPost = !readOnly && info.classes.length > 0;

  return (
    <div className="flex flex-col h-full overflow-hidden">
      {showNewPost && me && canPost && (
        <NewPostModal me={me} classes={info.classes} defaultClassId={classFilter}
          onClose={() => setShowNewPost(false)} onPost={handlePost} />
      )}

      {toast && (
        <div className="fixed top-20 left-1/2 -translate-x-1/2 z-50 px-4 py-3 rounded-xl text-sm font-semibold shadow-lg"
          style={{ background: "#0d1f4a", border: "1px solid rgba(240,192,64,0.4)", color: "#f0c040" }}>
          {toast}
        </div>
      )}

      {/* Cabeçalho: título, abas e filtro de turma */}
      <div className="px-4 pt-4 pb-3 shrink-0 space-y-3">
        <div className="flex items-center justify-between gap-3">
          <h1 className="text-lg font-black text-white" style={{ fontFamily: "'Space Grotesk',sans-serif" }}>Canal</h1>
          {info.canModerate && (
            <div className="flex gap-1 p-1 rounded-xl" style={{ background: "rgba(255,255,255,0.05)" }}>
              {(["feed", "moderacao"] as const).map((t) => (
                <button key={t} onClick={() => setTab(t)} className="px-3 py-1.5 rounded-lg text-xs font-semibold"
                  style={{ background: tab === t ? "rgba(240,192,64,0.15)" : "transparent", color: tab === t ? "#f0c040" : "rgba(255,255,255,0.5)" }}>
                  {t === "feed" ? "📰 Publicações" : `⏳ Aguardando aprovação${pendingCount ? ` (${pendingCount})` : ""}`}
                </button>
              ))}
            </div>
          )}
        </div>
        {info.classes.length > 1 && (
          <div className="flex gap-2 overflow-x-auto pb-1" style={{ scrollbarWidth: "none" }}>
            {[{ id: "", full_name: "Todas as turmas" }, ...info.classes].map((c) => {
              const active = classFilter === c.id;
              return (
                <button key={c.id || "all"} onClick={() => setClassFilter(c.id)}
                  className="px-3 py-1.5 rounded-full text-xs font-semibold shrink-0"
                  style={{
                    background: active ? "rgba(240,192,64,0.15)" : "rgba(255,255,255,0.05)",
                    border: `1px solid ${active ? "rgba(240,192,64,0.5)" : "rgba(255,255,255,0.1)"}`,
                    color: active ? "#f0c040" : "rgba(255,255,255,0.6)",
                  }}>
                  {c.full_name}
                </button>
              );
            })}
          </div>
        )}
        {demo && (
          <div className="flex gap-3 overflow-x-auto" style={{ scrollbarWidth: "none" }}>
            {MOCK_STORIES.map((s) => (
              <div key={s.id} className="flex flex-col items-center gap-1 shrink-0">
                <div className="w-14 h-14 rounded-full flex items-center justify-center text-lg font-black"
                  style={{ background: `${s.color}22`, border: `2px solid ${s.color}`, color: s.color }}>{s.initial}</div>
                <p className="text-xs" style={{ color: "rgba(255,255,255,0.6)" }}>{s.name}</p>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="shrink-0" style={{ height: "1px", background: "rgba(255,255,255,0.07)" }} />

      <div className="flex-1 overflow-y-auto">
        {tab === "moderacao" && info.canModerate ? (
          queueError
            ? <div className="p-4"><LoadError compact what="a fila de aprovação" error={queueError} onRetry={loadQueue} /></div>
            : <ModerationQueue queue={queue} onDecide={decide} />
        ) : (
          <>
            {readOnly && (
              <p className="px-4 py-3 text-xs" style={{ color: "rgba(255,255,255,0.4)", borderBottom: "1px solid rgba(255,255,255,0.05)" }}>
                👀 Você acompanha as publicações das turmas do seu filho. O canal é só para leitura.
              </p>
            )}
            {canPost && me && (
              <div className="flex items-center gap-3 px-4 py-3" style={{ borderBottom: "1px solid rgba(255,255,255,0.05)" }}>
                <div className="w-9 h-9 rounded-full flex items-center justify-center text-xs font-bold shrink-0"
                  style={{ background: `${ROLE_COLOR[me.role] ?? "#60a5fa"}20`, color: ROLE_COLOR[me.role] ?? "#60a5fa" }}>
                  {initials(me.name)}
                </div>
                <button onClick={() => setShowNewPost(true)} className="flex-1 text-left px-4 py-2.5 rounded-full text-sm"
                  style={{ background: "rgba(255,255,255,0.05)", color: "rgba(255,255,255,0.35)", border: "1px solid rgba(255,255,255,0.08)" }}>
                  O que está acontecendo na sua turma?
                </button>
              </div>
            )}
            {infoError && !postsError && <div className="p-4"><LoadError compact what="as suas turmas" error={infoError} onRetry={loadInfo} /></div>}
            {!readOnly && !loading && !infoError && info.classes.length === 0 && !demo && (
              <p className="px-4 py-3 text-xs" style={{ color: "rgba(255,255,255,0.4)" }}>
                Você ainda não está em nenhuma turma, então não há canal para acompanhar.
              </p>
            )}

            {loading ? (
              <div className="flex flex-col items-center justify-center py-16 gap-3">
                <div className="text-3xl animate-spin">🔄</div>
                <p className="text-sm" style={{ color: "rgba(255,255,255,0.4)" }}>Carregando canal...</p>
              </div>
            ) : postsError ? (
              <div className="p-4">
                <LoadError compact error={postsError} onRetry={() => { setLoading(true); loadPosts(); if (infoError) loadInfo(); }} />
              </div>
            ) : posts.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-16 gap-3 text-center px-8">
                <span className="text-5xl">📡</span>
                <p className="text-base font-bold text-white">Nenhuma publicação ainda</p>
                <p className="text-sm" style={{ color: "rgba(255,255,255,0.4)" }}>
                  {canPost ? "Seja o primeiro a compartilhar algo com a turma!" : "Quando a turma publicar algo, aparecerá aqui."}
                </p>
                {canPost && (
                  <button onClick={() => setShowNewPost(true)} className="mt-2 px-6 py-3 rounded-2xl text-sm font-bold"
                    style={{ background: "linear-gradient(135deg,#f0c040,#eab308)", color: "#0a1638" }}>
                    Criar publicação
                  </button>
                )}
              </div>
            ) : (
              <div className="p-4 space-y-3">
                {posts.map((p) => (
                  <PostCard key={p.id} post={p} meId={me?.id ?? ""} readOnly={readOnly}
                    canDelete={!readOnly && (p.author_id === me?.id || isStaff)} isStaff={isStaff}
                    showClass={info.classes.length > 1 && !classFilter}
                    onLike={toggleLike} onComment={handleComment} onDelete={handleDelete} onDeleteComment={handleDeleteComment} />
                ))}
                {posts.length >= limit && (
                  <button onClick={loadMore} disabled={loadingMore} className="w-full py-3 rounded-2xl text-sm font-semibold"
                    style={{ background: "rgba(255,255,255,0.05)", color: "rgba(255,255,255,0.6)", border: "1px solid rgba(255,255,255,0.1)" }}>
                    {loadingMore ? "Carregando…" : "Carregar mais"}
                  </button>
                )}
              </div>
            )}
          </>
        )}
        <div className="h-6" />
      </div>
    </div>
  );
}
