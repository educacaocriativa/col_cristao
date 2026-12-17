import { Router } from 'express';
import { query } from '../config/database';
import { authenticate, AuthRequest } from '../middleware/auth';
import { canAccessClass, familyClassIds } from '../utils/access';

const router = Router();
router.use(authenticate);

type User = NonNullable<AuthRequest['user']>;

const STAFF_ROLES = ['professor', 'admin', 'pedagogico', 'super_admin'];
const READ_ONLY_MESSAGE = 'Responsáveis podem acompanhar o canal, mas não publicar, curtir ou comentar.';
const MAX_CONTENT = 2000;
const PAGE_POSTS = 50;
const MAX_POSTS = 1000;

const isStaff = (u: User) => STAFF_ROLES.includes(u.role);

/** Turmas que o usuário acompanha no canal (ativas). */
async function visibleClasses(user: User): Promise<{ id: string; full_name: string }[]> {
  let sql = '';
  let params: unknown[] = [];
  switch (user.role) {
    case 'super_admin':
      sql = `SELECT id, full_name FROM classes WHERE active = true ORDER BY full_name`;
      break;
    case 'admin':
    case 'pedagogico':
      sql = `SELECT id, full_name FROM classes WHERE active = true AND school_id = $1 ORDER BY full_name`;
      params = [user.schoolId];
      break;
    case 'professor':
      sql = `SELECT id, full_name FROM classes WHERE active = true AND id IN (
               SELECT class_id FROM class_teachers WHERE teacher_id = $1
               UNION SELECT class_id FROM class_subjects WHERE teacher_id = $1)
             ORDER BY full_name`;
      params = [user.id];
      break;
    case 'aluno':
    case 'pais':
      sql = `SELECT id, full_name FROM classes WHERE active = true AND id = ANY($1::uuid[]) ORDER BY full_name`;
      params = [await familyClassIds(user)];
      break;
    default:
      return [];
  }
  return (await query(sql, params)).rows;
}

/** Equipe (professor da turma, admin/pedagógico da unidade, super) pode moderar a turma. */
async function canModerate(user: User, classId: string): Promise<boolean> {
  return isStaff(user) && canAccessClass(user, classId);
}

async function loadPost(postId: string) {
  const r = await query(`SELECT id, class_id, author_id, status FROM social_posts WHERE id = $1`, [postId]);
  return r.rows[0] as { id: string; class_id: string; author_id: string; status: string } | undefined;
}

const cleanContent = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

// ── GET /api/social/turmas ───────────────────────────────────
router.get('/turmas', async (req: AuthRequest, res) => {
  try {
    res.json({ classes: await visibleClasses(req.user!), canModerate: isStaff(req.user!), readOnly: req.user!.role === 'pais' });
  } catch (err) {
    console.error('GET /social/turmas:', err);
    res.status(500).json({ message: 'Erro ao listar turmas do canal.' });
  }
});

// ── GET /api/social/posts?class_id=&limit= ──────────────────
// limit = quantas publicações trazer, das mais novas às mais antigas ("Carregar mais" pede mais)
// Feed: publicações aprovadas + as do próprio usuário (pendentes/recusadas aparecem só para o autor)
router.get('/posts', async (req: AuthRequest, res) => {
  try {
    const user = req.user!;
    const classId = req.query.class_id ? String(req.query.class_id) : null;

    const asked = Number(req.query.limit);
    const limit = Number.isInteger(asked) ? Math.min(Math.max(asked, 1), MAX_POSTS) : PAGE_POSTS;

    let classIds: string[];
    if (classId) {
      if (!(await canAccessClass(user, classId))) { res.status(404).json({ message: 'Turma não encontrada.' }); return; }
      classIds = [classId];
    } else {
      classIds = (await visibleClasses(user)).map((c) => c.id);
    }
    if (!classIds.length) { res.json([]); return; }

    const result = await query(
      `SELECT sp.id, sp.class_id, sp.content, sp.media_urls, sp.status, sp.rejection_reason, sp.created_at,
              u.id AS author_id, u.name AS author_name, u.role AS author_role,
              c.full_name AS class_name,
              (SELECT COUNT(*)::int FROM social_likes sl WHERE sl.post_id = sp.id) AS likes_count,
              EXISTS(SELECT 1 FROM social_likes sl WHERE sl.post_id = sp.id AND sl.user_id = $2) AS liked_by_me,
              COALESCE(
                (SELECT json_agg(json_build_object(
                  'id', sc.id, 'content', sc.content, 'status', sc.status,
                  'author_id', sc.author_id, 'author_name', cu.name, 'created_at', sc.created_at
                ) ORDER BY sc.created_at)
                 FROM social_comments sc
                 JOIN users cu ON cu.id = sc.author_id
                 WHERE sc.post_id = sp.id AND (sc.status = 'approved' OR sc.author_id = $2)), '[]'
              ) AS comments
       FROM social_posts sp
       JOIN users u ON u.id = sp.author_id
       JOIN classes c ON c.id = sp.class_id
       WHERE sp.class_id = ANY($1::uuid[])
         AND (sp.status = 'approved' OR sp.author_id = $2)
       ORDER BY sp.created_at DESC, sp.id
       LIMIT $3`,
      [classIds, user.id, limit]
    );
    res.json(result.rows);
  } catch (err) {
    console.error('GET /social/posts:', err);
    res.status(500).json({ message: 'Erro ao listar posts.' });
  }
});

// ── POST /api/social/posts ───────────────────────────────────
router.post('/posts', async (req: AuthRequest, res) => {
  try {
    const user = req.user!;
    if (user.role === 'pais') { res.status(403).json({ message: READ_ONLY_MESSAGE }); return; }
    const classId = req.body?.class_id ? String(req.body.class_id) : '';
    const content = cleanContent(req.body?.content);
    if (!classId) { res.status(400).json({ message: 'Escolha a turma da publicação.' }); return; }
    if (!content) { res.status(400).json({ message: 'Escreva algo para publicar.' }); return; }
    if (content.length > MAX_CONTENT) { res.status(400).json({ message: `A publicação pode ter no máximo ${MAX_CONTENT} caracteres.` }); return; }
    if (!(await canAccessClass(user, classId))) { res.status(403).json({ message: 'Você não participa desta turma.' }); return; }

    // Equipe publica direto; aluno passa pela aprovação do professor
    const status = isStaff(user) ? 'approved' : 'pending';
    const result = await query(
      `INSERT INTO social_posts (class_id, author_id, content, status, reviewed_by, reviewed_at)
       VALUES ($1,$2,$3,$4,$5,$6) RETURNING id, created_at`,
      [classId, user.id, content, status, status === 'approved' ? user.id : null, status === 'approved' ? new Date() : null]
    );
    res.status(201).json({
      id: result.rows[0].id, created_at: result.rows[0].created_at, status,
      message: status === 'approved' ? 'Publicado.' : 'Enviado! Sua publicação aparece para a turma depois que o professor aprovar.',
    });
  } catch (err) {
    console.error('POST /social/posts:', err);
    res.status(500).json({ message: 'Erro ao criar post.' });
  }
});

// ── POST /api/social/posts/:id/like  (alterna curtir/descurtir) ─
router.post('/posts/:id/like', async (req: AuthRequest, res) => {
  try {
    const user = req.user!;
    if (user.role === 'pais') { res.status(403).json({ message: READ_ONLY_MESSAGE }); return; }
    const post = await loadPost(String(req.params.id));
    if (!post || post.status !== 'approved' || !(await canAccessClass(user, post.class_id))) {
      res.status(404).json({ message: 'Publicação não encontrada.' }); return;
    }
    const removed = await query(`DELETE FROM social_likes WHERE post_id = $1 AND user_id = $2`, [post.id, user.id]);
    const liked = removed.rowCount === 0;
    if (liked) {
      await query(`INSERT INTO social_likes (post_id, user_id) VALUES ($1,$2) ON CONFLICT DO NOTHING`, [post.id, user.id]);
    }
    const count = await query(`SELECT COUNT(*)::int AS n FROM social_likes WHERE post_id = $1`, [post.id]);
    await query(`UPDATE social_posts SET likes_count = $1 WHERE id = $2`, [count.rows[0].n, post.id]);
    res.json({ liked, likes_count: count.rows[0].n });
  } catch (err) {
    console.error('POST /social/posts/:id/like:', err);
    res.status(500).json({ message: 'Erro ao registrar curtida.' });
  }
});

// ── POST /api/social/posts/:id/comentarios ───────────────────
router.post('/posts/:id/comentarios', async (req: AuthRequest, res) => {
  try {
    const user = req.user!;
    if (user.role === 'pais') { res.status(403).json({ message: READ_ONLY_MESSAGE }); return; }
    const content = cleanContent(req.body?.content);
    if (!content) { res.status(400).json({ message: 'Escreva o comentário.' }); return; }
    if (content.length > MAX_CONTENT) { res.status(400).json({ message: `O comentário pode ter no máximo ${MAX_CONTENT} caracteres.` }); return; }
    const post = await loadPost(String(req.params.id));
    if (!post || post.status !== 'approved' || !(await canAccessClass(user, post.class_id))) {
      res.status(404).json({ message: 'Publicação não encontrada.' }); return;
    }
    const status = isStaff(user) ? 'approved' : 'pending';
    const result = await query(
      `INSERT INTO social_comments (post_id, author_id, content, status, reviewed_by)
       VALUES ($1,$2,$3,$4,$5) RETURNING id, created_at`,
      [post.id, user.id, content, status, status === 'approved' ? user.id : null]
    );
    res.status(201).json({
      id: result.rows[0].id, created_at: result.rows[0].created_at, status,
      message: status === 'approved' ? 'Comentário publicado.' : 'Comentário enviado para aprovação do professor.',
    });
  } catch (err) {
    console.error('POST /social/posts/:id/comentarios:', err);
    res.status(500).json({ message: 'Erro ao comentar.' });
  }
});

// ── DELETE /api/social/posts/:id ─────────────────────────────
// Autor apaga a própria publicação; equipe apaga nas turmas que modera
router.delete('/posts/:id', async (req: AuthRequest, res) => {
  try {
    const user = req.user!;
    const post = await loadPost(String(req.params.id));
    if (!post) { res.status(404).json({ message: 'Publicação não encontrada.' }); return; }
    const isAuthor = post.author_id === user.id && user.role !== 'pais';
    if (!isAuthor && !(await canModerate(user, post.class_id))) {
      res.status(403).json({ message: 'Você não pode excluir esta publicação.' }); return;
    }
    await query(`DELETE FROM social_posts WHERE id = $1`, [post.id]);
    res.json({ message: 'Post removido.' });
  } catch (err) {
    console.error('DELETE /social/posts/:id:', err);
    res.status(500).json({ message: 'Erro ao remover post.' });
  }
});

// ── DELETE /api/social/comentarios/:id ───────────────────────
// Mesma regra da publicação: quem escreveu, ou a equipe nas turmas que modera
router.delete('/comentarios/:id', async (req: AuthRequest, res) => {
  try {
    const user = req.user!;
    const r = await query(
      `SELECT sc.id, sc.author_id, sp.class_id FROM social_comments sc JOIN social_posts sp ON sp.id = sc.post_id WHERE sc.id = $1`,
      [String(req.params.id)]
    );
    const comment = r.rows[0];
    if (!comment) { res.status(404).json({ message: 'Comentário não encontrado.' }); return; }
    const isAuthor = comment.author_id === user.id && user.role !== 'pais';
    if (!isAuthor && !(await canModerate(user, comment.class_id))) {
      res.status(403).json({ message: 'Você não pode excluir este comentário.' }); return;
    }
    await query(`DELETE FROM social_comments WHERE id = $1`, [comment.id]);
    res.json({ message: 'Comentário removido.' });
  } catch (err) {
    console.error('DELETE /social/comentarios/:id:', err);
    res.status(500).json({ message: 'Erro ao remover comentário.' });
  }
});

// ── GET /api/social/moderacao?class_id= ──────────────────────
// Fila de publicações e comentários de alunos aguardando aprovação
router.get('/moderacao', async (req: AuthRequest, res) => {
  try {
    const user = req.user!;
    if (!isStaff(user)) { res.status(403).json({ message: 'Acesso negado.' }); return; }
    const classId = req.query.class_id ? String(req.query.class_id) : null;
    let classIds = (await visibleClasses(user)).map((c) => c.id);
    if (classId) classIds = classIds.filter((id) => id === classId);
    if (!classIds.length) { res.json({ posts: [], comments: [] }); return; }

    const posts = await query(
      `SELECT sp.id, sp.content, sp.created_at, sp.class_id, c.full_name AS class_name,
              u.name AS author_name, u.role AS author_role
       FROM social_posts sp
       JOIN users u ON u.id = sp.author_id
       JOIN classes c ON c.id = sp.class_id
       WHERE sp.status = 'pending' AND sp.class_id = ANY($1::uuid[])
       ORDER BY sp.created_at`,
      [classIds]
    );
    const comments = await query(
      `SELECT sc.id, sc.content, sc.created_at, sp.id AS post_id, sp.content AS post_content,
              c.full_name AS class_name, u.name AS author_name
       FROM social_comments sc
       JOIN social_posts sp ON sp.id = sc.post_id
       JOIN users u ON u.id = sc.author_id
       JOIN classes c ON c.id = sp.class_id
       WHERE sc.status = 'pending' AND sp.class_id = ANY($1::uuid[])
       ORDER BY sc.created_at`,
      [classIds]
    );
    res.json({ posts: posts.rows, comments: comments.rows });
  } catch (err) {
    console.error('GET /social/moderacao:', err);
    res.status(500).json({ message: 'Erro ao carregar a moderação.' });
  }
});

function parseDecision(body: unknown): { status: 'approved' | 'rejected'; reason: string | null } | null {
  const b = (body ?? {}) as { status?: string; reason?: string };
  if (b.status !== 'approved' && b.status !== 'rejected') return null;
  return { status: b.status, reason: b.status === 'rejected' && b.reason?.trim() ? b.reason.trim() : null };
}

// ── POST /api/social/posts/:id/moderar ───────────────────────
router.post('/posts/:id/moderar', async (req: AuthRequest, res) => {
  try {
    const decision = parseDecision(req.body);
    if (!decision) { res.status(400).json({ message: 'Decisão inválida.' }); return; }
    const post = await loadPost(String(req.params.id));
    if (!post) { res.status(404).json({ message: 'Publicação não encontrada.' }); return; }
    if (!(await canModerate(req.user!, post.class_id))) {
      res.status(403).json({ message: 'Você não modera esta turma.' }); return;
    }
    await query(
      `UPDATE social_posts SET status=$1, reviewed_by=$2, reviewed_at=NOW(), rejection_reason=$3, updated_at=NOW() WHERE id=$4`,
      [decision.status, req.user!.id, decision.reason, post.id]
    );
    res.json({ message: decision.status === 'approved' ? 'Publicação aprovada.' : 'Publicação recusada.' });
  } catch (err) {
    console.error('POST /social/posts/:id/moderar:', err);
    res.status(500).json({ message: 'Erro ao moderar post.' });
  }
});

// ── POST /api/social/comentarios/:id/moderar ─────────────────
router.post('/comentarios/:id/moderar', async (req: AuthRequest, res) => {
  try {
    const decision = parseDecision(req.body);
    if (!decision) { res.status(400).json({ message: 'Decisão inválida.' }); return; }
    const r = await query(
      `SELECT sc.id, sp.class_id FROM social_comments sc JOIN social_posts sp ON sp.id = sc.post_id WHERE sc.id = $1`,
      [String(req.params.id)]
    );
    const comment = r.rows[0];
    if (!comment) { res.status(404).json({ message: 'Comentário não encontrado.' }); return; }
    if (!(await canModerate(req.user!, comment.class_id))) {
      res.status(403).json({ message: 'Você não modera esta turma.' }); return;
    }
    await query(`UPDATE social_comments SET status=$1, reviewed_by=$2 WHERE id=$3`, [decision.status, req.user!.id, comment.id]);
    res.json({ message: decision.status === 'approved' ? 'Comentário aprovado.' : 'Comentário recusado.' });
  } catch (err) {
    console.error('POST /social/comentarios/:id/moderar:', err);
    res.status(500).json({ message: 'Erro ao moderar comentário.' });
  }
});

export default router;
