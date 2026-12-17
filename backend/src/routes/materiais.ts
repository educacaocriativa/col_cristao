import { Router, Response, NextFunction } from 'express';
import multer from 'multer';
import path from 'path';
import fs from 'fs';
import { randomUUID } from 'crypto';
import { query } from '../config/database';
import { authenticate, authenticateFile, authorize, AuthRequest } from '../middleware/auth';
import { canAccessClass, currentClassesSql, teachesRowSql } from '../utils/access';
import { parseVimeo, vimeoCanonicalUrl, vimeoHashFromUrl } from '../utils/vimeo';

const router = Router();

type User = NonNullable<AuthRequest['user']>;

class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

function sendError(res: Response, err: unknown, fallback: string, tag: string) {
  if (err instanceof HttpError) { res.status(err.status).json({ message: err.message }); return; }
  console.error(tag, err);
  res.status(500).json({ message: fallback });
}

// ── Armazenamento de PDFs (mesmo esquema dos livros: disco local, leitura protegida) ──
const UPLOAD_DIR = path.resolve(process.env.UPLOADS_DIR || './uploads', 'materials');
fs.mkdirSync(UPLOAD_DIR, { recursive: true });
const MAX_MATERIAL_MB = Number(process.env.MAX_MATERIAL_MB || 50);

const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, UPLOAD_DIR),
    filename: (_req, _file, cb) => cb(null, `${randomUUID()}.pdf`),
  }),
  limits: { fileSize: MAX_MATERIAL_MB * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const isPdf = file.mimetype === 'application/pdf' && /\.pdf$/i.test(file.originalname || '');
    if (!isPdf) return cb(new Error('Apenas arquivos PDF são aceitos.'));
    cb(null, true);
  },
});

function uploadPdf(req: AuthRequest, res: Response, next: NextFunction): void {
  upload.single('file')(req, res, (err: unknown) => {
    if (!err) return next();
    if (err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE') {
      res.status(413).json({ message: `Arquivo muito grande. Limite: ${MAX_MATERIAL_MB} MB.` });
      return;
    }
    res.status(400).json({ message: err instanceof Error ? err.message : 'Erro no upload.' });
  });
}

function removeFile(name: string | null | undefined) {
  if (!name) return;
  const p = path.join(UPLOAD_DIR, path.basename(name));
  fs.unlink(p, () => {});
}

// ── Regras de visibilidade ────────────────────────────────────
/**
 * Filtro SQL (sobre o alias `m`) dos materiais que o usuário pode ver.
 * Aluno: materiais das disciplinas das suas turmas (gerais da disciplina ou da sua turma).
 * Professor: os que criou + os das disciplinas que leciona.
 * Admin/coordenação: os da própria unidade. Super admin: todos.
 */
function visibility(user: User, params: unknown[]): string {
  switch (user.role) {
    case 'super_admin':
      return 'TRUE';
    case 'admin':
    case 'pedagogico':
      params.push(user.schoolId);
      return `m.school_id = $${params.length}`;
    case 'professor':
      params.push(user.id);
      return `(m.creator_id = $${params.length} OR m.subject_id IN (
                SELECT subject_id FROM class_subjects WHERE teacher_id = $${params.length}))`;
    case 'aluno':
      params.push(user.id);
      return `m.published = true AND (
                (m.class_id IS NULL AND m.subject_id IN (
                   SELECT cs.subject_id FROM class_subjects cs
                   WHERE cs.class_id IN (${currentClassesSql(`$${params.length}`)})))
                OR m.class_id IN (${currentClassesSql(`$${params.length}`)}))`;
    default:
      return 'FALSE';
  }
}

/** Pode criar/gerenciar material desta disciplina? Devolve a escola da disciplina. */
async function assertCanManageSubject(user: User, subjectId: unknown): Promise<string> {
  if (typeof subjectId !== 'string' || !subjectId) throw new HttpError(400, 'Escolha a disciplina.');
  const s = await query(`SELECT school_id FROM subjects WHERE id = $1`, [subjectId]);
  const subject = s.rows[0];
  if (!subject) throw new HttpError(404, 'Disciplina não encontrada.');
  if (user.role === 'professor') {
    const t = await query(`SELECT 1 FROM class_subjects WHERE subject_id = $1 AND teacher_id = $2 LIMIT 1`, [subjectId, user.id]);
    if (!t.rows.length) throw new HttpError(403, 'Você só pode adicionar materiais nas disciplinas que leciona.');
  } else if (user.role !== 'super_admin' && subject.school_id !== user.schoolId) {
    throw new HttpError(404, 'Disciplina não encontrada.');
  }
  return subject.school_id;
}

function requireVimeo(v: unknown) {
  const ref = parseVimeo(v);
  if (!ref) throw new HttpError(400, 'Informe o ID do Vimeo (só números) ou o link do vídeo no Vimeo.');
  return ref;
}

function parseCommon(body: Record<string, unknown>) {
  const title = typeof body.title === 'string' ? body.title.trim() : '';
  if (!title) throw new HttpError(400, 'Informe o título do material.');
  if (title.length > 255) throw new HttpError(400, 'Título muito longo (máx. 255 caracteres).');
  const description = typeof body.description === 'string' && body.description.trim()
    ? body.description.trim().slice(0, 2000) : null;
  let bimester: number | null = null;
  if (body.bimester !== undefined && body.bimester !== null && body.bimester !== '') {
    bimester = Number(body.bimester);
    if (![1, 2, 3, 4].includes(bimester)) throw new HttpError(400, 'Bimestre inválido.');
  }
  const classId = typeof body.class_id === 'string' && body.class_id ? body.class_id : null;
  return { title, description, bimester, classId };
}

async function assertClassForSubject(user: User, classId: string | null, subjectId: string) {
  if (!classId) return;
  if (!(await canAccessClass(user, classId))) throw new HttpError(404, 'Turma não encontrada.');
  const r = await query(`SELECT teacher_id FROM class_subjects WHERE class_id = $1 AND subject_id = $2`, [classId, subjectId]);
  if (!r.rows.length) throw new HttpError(400, 'Esta disciplina não faz parte da turma escolhida.');
  if (user.role === 'professor' && !r.rows.some((x) => x.teacher_id === user.id)) {
    throw new HttpError(403, 'Você não leciona esta disciplina nesta turma.');
  }
}

/** `user` é o parâmetro com o id de quem consulta. */
const selectMaterial = (user: string) => `
  SELECT m.id, m.title, m.description, m.material_type,
         m.vimeo_id, m.vimeo_url, m.file_url, (m.s3_key IS NOT NULL) AS has_file, m.file_size_bytes,
         m.bimester, m.published, m.created_at, m.creator_id, m.school_id, m.class_id,
         u.role AS creator_role, ${teachesRowSql('m', user)} AS teaches,
         sub.id AS subject_id, sub.name AS subject_name, sub.color AS subject_color, sub.icon AS subject_icon,
         c.full_name AS class_name, u.name AS creator_name
  FROM materials m
  JOIN subjects sub ON sub.id = m.subject_id
  LEFT JOIN classes c ON c.id = m.class_id
  JOIN users u ON u.id = m.creator_id`;

type MaterialOwner = {
  creator_id: string; school_id: string; class_id: string | null;
  /** O professor leciona hoje a disciplina na turma do material? */ teaches: boolean;
  creator_role: string;
};
/**
 * Material de uma turma acompanha a disciplina: quem a leciona hoje remove o que os
 * professores colocaram. O geral da disciplina (sem turma) continua com quem criou.
 */
function canDelete(user: User, m: MaterialOwner) {
  if (user.role === 'professor' && m.class_id) {
    return m.teaches && (m.creator_id === user.id || m.creator_role === 'professor');
  }
  return m.creator_id === user.id
    || user.role === 'super_admin'
    || (user.role === 'admin' && m.school_id === user.schoolId);
}

// ── GET /api/materiais/disciplinas — disciplinas em que o usuário pode publicar ──
router.get('/disciplinas', authenticate, authorize('professor', 'admin', 'super_admin'), async (req: AuthRequest, res) => {
  try {
    const user = req.user!;
    const r = user.role === 'professor'
      ? await query(
          `SELECT DISTINCT s.id AS subject_id, s.name, s.color, s.icon
           FROM class_subjects cs JOIN subjects s ON s.id = cs.subject_id
           JOIN classes c ON c.id = cs.class_id
           WHERE cs.teacher_id = $1 AND COALESCE(c.active, true) = true
           ORDER BY s.name`, [user.id])
      : await query(
          `SELECT s.id AS subject_id, s.name, s.color, s.icon FROM subjects s
           WHERE ($1::uuid IS NULL OR s.school_id = $1) AND COALESCE(s.active, true) = true
           ORDER BY s.name`, [user.role === 'super_admin' ? user.schoolId || null : user.schoolId]);
    res.json(r.rows);
  } catch (err) {
    sendError(res, err, 'Erro ao listar disciplinas.', 'GET /materiais/disciplinas:');
  }
});

// ── GET /api/materiais ───────────────────────────────────────
router.get('/', authenticate, async (req: AuthRequest, res) => {
  try {
    const user = req.user!;
    const { subject_id, class_id, bimester, material_type } = req.query;
    const params: unknown[] = [];
    params.push(user.id);
    let sql = `${selectMaterial('$1')} WHERE ${visibility(user, params)}`;
    if (subject_id) { params.push(subject_id); sql += ` AND m.subject_id = $${params.length}`; }
    if (class_id) { params.push(class_id); sql += ` AND m.class_id = $${params.length}`; }
    if (bimester) { params.push(Number(bimester)); sql += ` AND m.bimester = $${params.length}`; }
    if (material_type) { params.push(material_type); sql += ` AND m.material_type = $${params.length}`; }
    sql += ' ORDER BY sub.name, m.bimester NULLS LAST, m.created_at DESC';

    const result = await query(sql, params);
    res.json(result.rows.map(({ vimeo_url, creator_role, teaches, ...m }) => ({ ...m, vimeo_hash: vimeoHashFromUrl(vimeo_url), can_delete: canDelete(user, { ...m, creator_role, teaches } as unknown as MaterialOwner) })));
  } catch (err) {
    sendError(res, err, 'Erro ao listar materiais.', 'GET /materiais:');
  }
});

// ── POST /api/materiais — videoaula (Vimeo) ou PDF por link ──
router.post('/', authenticate, authorize('professor', 'admin', 'super_admin'), async (req: AuthRequest, res) => {
  try {
    const user = req.user!;
    const body = req.body ?? {};
    const c = parseCommon(body);
    const schoolId = await assertCanManageSubject(user, body.subject_id);
    await assertClassForSubject(user, c.classId, body.subject_id);

    let vimeoId: string | null = null;
    let vimeoUrl: string | null = null;
    let fileUrl: string | null = null;
    if (body.material_type === 'video') {
      const ref = requireVimeo(body.vimeo_id);
      vimeoId = ref.id;
      vimeoUrl = vimeoCanonicalUrl(ref);
    } else if (body.material_type === 'pdf') {
      const url = typeof body.file_url === 'string' ? body.file_url.trim() : '';
      let ok = false;
      try { ok = ['http:', 'https:'].includes(new URL(url).protocol); } catch { ok = false; }
      if (!ok) throw new HttpError(400, 'Informe um link válido (começando com http:// ou https://) ou envie o arquivo PDF.');
      fileUrl = url;
    } else {
      throw new HttpError(400, 'Tipo de material inválido.');
    }

    const result = await query(
      `INSERT INTO materials (school_id, class_id, subject_id, creator_id, title, description,
        material_type, vimeo_id, vimeo_url, file_url, bimester, published)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,true) RETURNING id`,
      [schoolId, c.classId, body.subject_id, user.id, c.title, c.description,
       body.material_type, vimeoId, vimeoUrl, fileUrl, c.bimester]
    );
    res.status(201).json({ id: result.rows[0].id, message: 'Material adicionado.' });
  } catch (err) {
    sendError(res, err, 'Erro ao criar material.', 'POST /materiais:');
  }
});

// ── POST /api/materiais/upload — PDF enviado como arquivo ────
router.post('/upload', authenticate, authorize('professor', 'admin', 'super_admin'), uploadPdf, async (req: AuthRequest, res) => {
  const file = req.file;
  try {
    const user = req.user!;
    if (!file) throw new HttpError(400, 'Escolha o arquivo PDF.');
    const body = req.body ?? {};
    const c = parseCommon(body);
    const schoolId = await assertCanManageSubject(user, body.subject_id);
    await assertClassForSubject(user, c.classId, body.subject_id);

    // Confere a assinatura do arquivo: todo PDF começa com "%PDF".
    const fd = fs.openSync(file.path, 'r');
    const head = Buffer.alloc(4);
    fs.readSync(fd, head, 0, 4, 0);
    fs.closeSync(fd);
    if (head.toString('latin1') !== '%PDF') throw new HttpError(400, 'O arquivo enviado não é um PDF válido.');

    const result = await query(
      `INSERT INTO materials (school_id, class_id, subject_id, creator_id, title, description,
        material_type, s3_key, file_size_bytes, bimester, published)
       VALUES ($1,$2,$3,$4,$5,$6,'pdf',$7,$8,$9,true) RETURNING id`,
      [schoolId, c.classId, body.subject_id, user.id, c.title, c.description,
       file.filename, file.size, c.bimester]
    );
    res.status(201).json({ id: result.rows[0].id, message: 'Material adicionado.' });
  } catch (err) {
    if (file) removeFile(file.filename);
    sendError(res, err, 'Erro ao enviar material.', 'POST /materiais/upload:');
  }
});

// ── GET /api/materiais/:id/file — leitura protegida do PDF enviado ──
router.get('/:id/file', authenticateFile, async (req: AuthRequest, res) => {
  try {
    const user = req.user!;
    const params: unknown[] = [req.params.id];
    const r = await query(
      `SELECT m.s3_key FROM materials m WHERE m.id = $1 AND ${visibility(user, params)}`,
      params
    );
    const key = r.rows[0]?.s3_key as string | undefined;
    if (!key) throw new HttpError(404, 'Material não encontrado.');
    const filePath = path.join(UPLOAD_DIR, path.basename(key));
    if (!fs.existsSync(filePath)) throw new HttpError(404, 'Arquivo do material não encontrado.');
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', 'inline');
    res.setHeader('Cache-Control', 'private, no-store, max-age=0');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Download-Options', 'noopen');
    fs.createReadStream(filePath).pipe(res);
  } catch (err) {
    sendError(res, err, 'Erro ao carregar arquivo.', 'GET /materiais/:id/file:');
  }
});

// ── DELETE /api/materiais/:id ────────────────────────────────
router.delete('/:id', authenticate, authorize('professor', 'admin', 'super_admin'), async (req: AuthRequest, res) => {
  try {
    const user = req.user!;
    const r = await query(
      `SELECT m.id, m.creator_id, m.school_id, m.class_id, m.s3_key, u.role AS creator_role, ${teachesRowSql('m', '$2')} AS teaches
       FROM materials m JOIN users u ON u.id = m.creator_id WHERE m.id = $1`,
      [req.params.id, user.id]
    );
    const m = r.rows[0];
    if (!m || (!canDelete(user, m) && user.role !== 'professor')) throw new HttpError(404, 'Material não encontrado.');
    if (!canDelete(user, m)) throw new HttpError(403, m.class_id
      ? 'Você só pode remover materiais de professores, nas disciplinas que leciona.' : 'Só quem criou o material pode removê-lo.');
    await query(`DELETE FROM materials WHERE id = $1`, [m.id]);
    removeFile(m.s3_key);
    res.json({ message: 'Material removido.' });
  } catch (err) {
    sendError(res, err, 'Erro ao remover material.', 'DELETE /materiais/:id:');
  }
});

export default router;
