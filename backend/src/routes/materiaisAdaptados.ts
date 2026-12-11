import { Router, Response, NextFunction } from 'express';
import multer from 'multer';
import path from 'path';
import fs from 'fs';
import { randomUUID } from 'crypto';
import { z } from 'zod';
import { query, withTransaction } from '../config/database';
import { authenticate, authorize, AuthRequest } from '../middleware/auth';
import { ADAPTED_GRADES, ADAPTED_PROFILE_IDS } from '../utils/adaptedProfiles';

// Biblioteca de Materiais Adaptados: coleção → livro → lição → um PDF por tipo
// de adaptação (TEA, TDAH, dislexia...).
//   - super admin: cria, envia, edita, desativa e libera coleções por unidade;
//   - direção, pedagógico e professor: veem e baixam o que é de coleção ativa e
//     liberada para a própria unidade;
//   - aluno e responsável: nada.
// Sem acesso ou desativado responde igual a inexistente (404).

const router = Router();
router.use(authenticate, authorize('super_admin', 'admin', 'pedagogico', 'professor'));
const staff = authorize('super_admin');

type User = NonNullable<AuthRequest['user']>;

class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

/** Violação de UNIQUE do Postgres vira 409 com a mensagem certa. */
const CONFLICTS: Record<string, string> = {
  uq_adapted_collections_name: 'Já existe uma coleção com esse nome.',
  uq_adapted_books: 'Já existe um livro com esse nome nesta série da coleção.',
  uq_adapted_lessons: 'Já existe uma lição com esse nome neste livro.',
  uq_adapted_materials_profile: 'Esta lição já tem um PDF desse tipo de adaptação.',
};

type Handler = (req: AuthRequest, res: Response) => Promise<unknown>;
/** Erros de regra viram resposta; qualquer outro vira 500 com registro no log. */
function route(fn: Handler) {
  return async (req: AuthRequest, res: Response): Promise<void> => {
    try {
      await fn(req, res);
    } catch (err) {
      const pg = err as { code?: string; constraint?: string };
      if (err instanceof HttpError) { res.status(err.status).json({ message: err.message }); return; }
      if (pg.code === '23505' && pg.constraint && CONFLICTS[pg.constraint]) {
        res.status(409).json({ message: CONFLICTS[pg.constraint] });
        return;
      }
      console.error(`${req.method} ${req.originalUrl.split('?')[0]}:`, err);
      res.status(500).json({ message: 'Não foi possível concluir a ação. Tente novamente.' });
    }
  };
}

function parse<T>(schema: z.ZodType<T>, body: unknown): T {
  const parsed = schema.safeParse(body ?? {});
  if (!parsed.success) throw new HttpError(400, parsed.error.issues[0]?.message ?? 'Dados inválidos.');
  return parsed.data;
}

/** PATCH: precisa ter ao menos um campo. */
function parsePatch<T extends Record<string, unknown>>(schema: z.ZodType<T>, body: unknown): T {
  const data = parse(schema, body);
  if (!Object.values(data).some((v) => v !== undefined)) throw new HttpError(400, 'Nada para atualizar.');
  return data;
}

// ── Validação ────────────────────────────────────────────────
const text = (empty: string, max: number, tooLong: string) =>
  z.string({ error: empty }).trim().min(1, empty).max(max, tooLong);
const COLLECTION = text('Informe o nome da coleção.', 160, 'O nome da coleção aceita no máximo 160 caracteres.');
const TITLE = text('Informe o nome do livro.', 200, 'O nome do livro aceita no máximo 200 caracteres.');
const LESSON = text('Informe o nome da lição.', 200, 'O nome da lição aceita no máximo 200 caracteres.');
const SUBJECT = z.string({ error: 'Informe o componente curricular.' }).trim()
  .max(120, 'O componente curricular aceita no máximo 120 caracteres.');
const GRADE = z.enum(ADAPTED_GRADES as [string, ...string[]], { error: 'Escolha um ano ou série da lista.' });
const PROFILE = z.enum(ADAPTED_PROFILE_IDS as [string, ...string[]], { error: 'Escolha um dos tipos de adaptação.' });
const ACTIVE = z.boolean({ error: 'Escolha entre ativo e desativado.' });

const collectionCreate = z.object({ name: COLLECTION });
const collectionPatch = z.object({ name: COLLECTION.optional(), active: ACTIVE.optional() });
const bookPatch = z.object({ title: TITLE.optional(), grade: GRADE.optional(), subject: SUBJECT.optional(), active: ACTIVE.optional() });
const lessonPatch = z.object({ name: LESSON.optional(), active: ACTIVE.optional() });
const materialPatch = z.object({ profile: PROFILE });
const uploadSchema = z.object({
  collection_id: z.uuid({ error: 'Escolha a coleção.' }),
  grade: GRADE, profile: PROFILE, title: TITLE, lesson: LESSON, subject: SUBJECT.optional(),
});
const grantsSchema = z.object({
  school_ids: z.array(z.uuid({ error: 'Unidade inválida.' }), { error: 'Escolha as unidades.' }).max(1000),
});

// ── Arquivos (disco local, leitura sempre pela API) ──────────
const ROOT = path.resolve(process.env.UPLOADS_DIR || './uploads', 'adapted-materials');
const COVERS = path.join(ROOT, 'covers');
fs.mkdirSync(COVERS, { recursive: true });
const MAX_PDF_MB = Number(process.env.MAX_ADAPTED_MB || 300);
const MAX_COVER_MB = 5;

const pdfUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, ROOT),
    filename: (_req, _file, cb) => cb(null, `${randomUUID()}.pdf`),
  }),
  limits: { fileSize: MAX_PDF_MB * 1024 * 1024, files: 1, fields: 20 },
  fileFilter: (_req, file, cb) => {
    if (file.mimetype !== 'application/pdf') return cb(new Error('Envie a lição adaptada em PDF.'));
    cb(null, true);
  },
});
const coverUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_COVER_MB * 1024 * 1024, files: 1, fields: 5 },
});

function single(up: multer.Multer, tooLarge: string) {
  return (req: AuthRequest, res: Response, next: NextFunction): void => {
    up.single('file')(req, res, (err: unknown) => {
      if (!err) return next();
      if (err instanceof multer.MulterError) {
        if (err.code === 'LIMIT_FILE_SIZE') { res.status(413).json({ message: tooLarge }); return; }
        res.status(400).json({ message: 'Envie um único arquivo.' });
        return;
      }
      res.status(400).json({ message: err instanceof Error ? err.message : 'Erro no upload.' });
    });
  };
}
const onePdf = single(pdfUpload, `O PDF passa do limite de ${MAX_PDF_MB} MB. Envie um arquivo menor.`);
const oneCover = single(coverUpload, `A foto passa do limite de ${MAX_COVER_MB} MB. Envie uma imagem menor.`);

function removeFile(dir: string, name: string | null | undefined): void {
  if (!name) return;
  fs.unlink(path.join(dir, path.basename(name)), (err) => {
    if (err && err.code !== 'ENOENT') console.error('Materiais adaptados: falha ao apagar arquivo:', err.message);
  });
}

async function assertPdf(file: Express.Multer.File | undefined): Promise<void> {
  if (!file) throw new HttpError(400, 'Envie o PDF da lição adaptada.');
  const fd = await fs.promises.open(file.path, 'r');
  try {
    const head = Buffer.alloc(4);
    await fd.read(head, 0, 4, 0);
    if (head.toString('latin1') !== '%PDF') throw new HttpError(400, 'PDF inválido ou corrompido. Envie outro arquivo.');
  } finally {
    await fd.close();
  }
}

/** Nome original do arquivo: o multer lê como latin1; aqui volta a UTF-8, sem barras nem controles. */
function originalName(file: Express.Multer.File): string {
  const utf8 = Buffer.from(file.originalname || '', 'latin1').toString('utf8');
  const clean = Array.from(utf8.replace(/[\x00-\x1f\x7f\\/]/g, '_')).slice(0, 200).join('').trim();
  return clean || 'licao.pdf';
}

/** O tipo da foto vem dos bytes, não do que o navegador diz. */
function sniffCover(b: Buffer): { type: string; ext: string } | null {
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { type: 'image/jpeg', ext: 'jpg' };
  if (b.length > 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return { type: 'image/png', ext: 'png' };
  if (b.length > 12 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return { type: 'image/webp', ext: 'webp' };
  return null;
}

/** Envia o arquivo; se a leitura falhar no meio, encerra a conexão sem derrubar o servidor. */
function streamFile(res: Response, filePath: string): void {
  const stream = fs.createReadStream(filePath);
  stream.on('error', (err) => {
    console.error('Materiais adaptados: leitura de arquivo:', err.message);
    res.destroy();
  });
  res.on('close', () => stream.destroy());
  stream.pipe(res);
}

// ── Visibilidade ─────────────────────────────────────────────
/** Coleções (alias c) que o usuário enxerga: o super admin, todas; os demais, as ativas e liberadas para a unidade. */
function collectionScope(user: User, params: unknown[]): string {
  if (user.role === 'super_admin') return 'TRUE';
  params.push(user.schoolId ?? null);
  return `(c.active AND EXISTS (SELECT 1 FROM adapted_collection_schools g
            WHERE g.collection_id = c.id AND g.school_id = $${params.length}))`;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// ── GET / — coleções e, com ?collection=<id>, os PDFs dela ───
router.get('/', route(async (req, res) => {
  const user = req.user!;
  // Só o super admin, e só na tela de gerenciar, vê o que está desativado.
  const manage = user.role === 'super_admin' && req.query.manage === '1';
  const params: unknown[] = [manage];
  const scope = collectionScope(user, params);
  const collections = (await query(
    `SELECT c.id, c.name, c.active, c.cover_file AS cover,
            COUNT(m.id) FILTER (WHERE $1::boolean OR (b.active AND l.active))::int AS count
       FROM adapted_collections c
       LEFT JOIN adapted_books b ON b.collection_id = c.id
       LEFT JOIN adapted_lessons l ON l.book_id = b.id
       LEFT JOIN adapted_materials m ON m.lesson_id = l.id
      WHERE ${scope} AND ($1::boolean OR c.active)
      GROUP BY c.id ORDER BY lower(c.name)`, params)).rows;

  const asked = req.query.collection;
  const wanted = typeof asked === 'string' && UUID_RE.test(asked) ? asked.toLowerCase() : null;
  const items = wanted && collections.some((c) => c.id === wanted) ? (await query(
    `SELECT m.id, m.profile, m.original_name AS filename, m.size_bytes::float8 AS size_bytes,
            b.collection_id, b.id AS book_id, b.title, b.grade, b.subject, b.active AS book_active,
            l.id AS lesson_id, l.name AS lesson, l.active AS lesson_active
       FROM adapted_materials m
       JOIN adapted_lessons l ON l.id = m.lesson_id
       JOIN adapted_books b ON b.id = l.book_id
      WHERE b.collection_id = $1 AND ($2::boolean OR (b.active AND l.active))
      ORDER BY b.grade, b.title, l.name, m.profile
      LIMIT 5000`, [wanted, manage])).rows : [];
  res.setHeader('Cache-Control', 'private, no-store');
  res.json({ collections, items });
}));

// ── Coleções ─────────────────────────────────────────────────
router.post('/colecoes', staff, route(async (req, res) => {
  const { name } = parse(collectionCreate, req.body);
  const r = await query(
    `INSERT INTO adapted_collections (name, created_by) VALUES ($1, $2) RETURNING id, name, active`, [name, req.user!.id]);
  res.status(201).json(r.rows[0]);
}));

router.patch('/colecoes/:id', staff, route(async (req, res) => {
  const v = parsePatch(collectionPatch, req.body);
  const r = await query(
    `UPDATE adapted_collections SET name = COALESCE($2, name), active = COALESCE($3, active)
      WHERE id = $1 RETURNING id, name, active`, [req.params.id, v.name ?? null, v.active ?? null]);
  if (!r.rows[0]) throw new HttpError(404, 'Coleção não encontrada.');
  res.json(r.rows[0]);
}));

/** Grava a capa nova (ou null) e devolve a antiga, para apagar do disco depois. */
async function swapCover(id: unknown, file: string | null, type: string | null): Promise<string | null> {
  return withTransaction(async (client) => {
    const old = await client.query('SELECT cover_file FROM adapted_collections WHERE id = $1 FOR UPDATE', [id]);
    if (!old.rows[0]) throw new HttpError(404, 'Coleção não encontrada.');
    await client.query('UPDATE adapted_collections SET cover_file = $2, cover_type = $3 WHERE id = $1', [id, file, type]);
    return old.rows[0].cover_file as string | null;
  });
}

router.put('/colecoes/:id/capa', staff, oneCover, route(async (req, res) => {
  const kind = req.file ? sniffCover(req.file.buffer) : null;
  if (!req.file || !kind) throw new HttpError(415, 'Envie a foto em JPG, PNG ou WebP.');
  const name = `${randomUUID()}.${kind.ext}`;
  await fs.promises.writeFile(path.join(COVERS, name), req.file.buffer);
  let old: string | null;
  try {
    old = await swapCover(req.params.id, name, kind.type);
  } catch (err) {
    removeFile(COVERS, name);
    throw err;
  }
  removeFile(COVERS, old);
  res.json({ cover: name });
}));

router.delete('/colecoes/:id/capa', staff, route(async (req, res) => {
  removeFile(COVERS, await swapCover(req.params.id, null, null));
  res.json({ cover: null });
}));

router.get('/colecoes/:id/capa', route(async (req, res) => {
  const params: unknown[] = [req.params.id];
  const scope = collectionScope(req.user!, params);
  const r = await query(
    `SELECT c.cover_file, c.cover_type FROM adapted_collections c WHERE c.id = $1 AND ${scope}`, params);
  const c = r.rows[0];
  const file = c?.cover_file ? path.join(COVERS, path.basename(c.cover_file)) : null;
  if (!file || !fs.existsSync(file)) throw new HttpError(404, 'Foto não encontrada.');
  res.setHeader('Content-Type', c.cover_type);
  // O nome do arquivo muda a cada troca (?v=), então a foto pode ficar no cache.
  res.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  streamFile(res, file);
}));

// ── Acessos: unidades que veem a coleção ─────────────────────
router.get('/colecoes/:id/acessos', staff, route(async (req, res) => {
  const c = await query('SELECT 1 FROM adapted_collections WHERE id = $1', [req.params.id]);
  if (!c.rows.length) throw new HttpError(404, 'Coleção não encontrada.');
  const r = await query(
    `SELECT s.id, s.name, s.city, s.state, s.active, (g.school_id IS NOT NULL) AS granted
       FROM schools s
       LEFT JOIN adapted_collection_schools g ON g.school_id = s.id AND g.collection_id = $1
      WHERE s.deleted_at IS NULL ORDER BY s.name`, [req.params.id]);
  res.json(r.rows);
}));

router.put('/colecoes/:id/acessos', staff, route(async (req, res) => {
  const ids = [...new Set(parse(grantsSchema, req.body).school_ids.map((x) => x.toLowerCase()))];
  await withTransaction(async (client) => {
    const c = await client.query('SELECT 1 FROM adapted_collections WHERE id = $1 FOR UPDATE', [req.params.id]);
    if (!c.rows.length) throw new HttpError(404, 'Coleção não encontrada.');
    const found = await client.query('SELECT id FROM schools WHERE id = ANY($1::uuid[]) AND deleted_at IS NULL', [ids]);
    if (found.rows.length !== ids.length) throw new HttpError(400, 'Unidade não encontrada.');
    // Unidade na lixeira não aparece na lista: a liberação dela fica como estava.
    await client.query(
      `DELETE FROM adapted_collection_schools g USING schools s
        WHERE g.collection_id = $1 AND s.id = g.school_id AND s.deleted_at IS NULL AND NOT (g.school_id = ANY($2::uuid[]))`,
      [req.params.id, ids]);
    await client.query(
      `INSERT INTO adapted_collection_schools (collection_id, school_id, granted_by)
       SELECT $1, x, $3 FROM unnest($2::uuid[]) x ON CONFLICT DO NOTHING`, [req.params.id, ids, req.user!.id]);
  });
  res.json({ message: 'Acessos salvos.' });
}));

// ── Livros e lições ──────────────────────────────────────────
router.patch('/livros/:id', staff, route(async (req, res) => {
  const v = parsePatch(bookPatch, req.body);
  const r = await query(
    `UPDATE adapted_books SET title = COALESCE($2, title), grade = COALESCE($3, grade),
            subject = COALESCE($4, subject), active = COALESCE($5, active)
      WHERE id = $1 RETURNING id, title, grade, subject, active`,
    [req.params.id, v.title ?? null, v.grade ?? null, v.subject ?? null, v.active ?? null]);
  if (!r.rows[0]) throw new HttpError(404, 'Livro não encontrado.');
  res.json(r.rows[0]);
}));

router.patch('/licoes/:id', staff, route(async (req, res) => {
  const v = parsePatch(lessonPatch, req.body);
  const r = await query(
    `UPDATE adapted_lessons SET name = COALESCE($2, name), active = COALESCE($3, active)
      WHERE id = $1 RETURNING id, name, active`, [req.params.id, v.name ?? null, v.active ?? null]);
  if (!r.rows[0]) throw new HttpError(404, 'Lição não encontrada.');
  res.json(r.rows[0]);
}));

// ── PDFs ─────────────────────────────────────────────────────
// Envio: cria (ou reaproveita) o livro e a lição. O ON CONFLICT trava as linhas,
// então dois envios ao mesmo tempo não duplicam nada. Livro que já existe
// mantém o componente curricular dele.
router.post('/', staff, onePdf, route(async (req, res) => {
  const file = req.file;
  try {
    const v = parse(uploadSchema, req.body);
    await assertPdf(file);
    const saved = await withTransaction(async (client) => {
      const c = await client.query('SELECT active FROM adapted_collections WHERE id = $1', [v.collection_id]);
      if (!c.rows[0]) throw new HttpError(404, 'Coleção não encontrada.');
      const b = await client.query(
        `INSERT INTO adapted_books (collection_id, grade, title, subject, created_by) VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (collection_id, grade, lower(title)) DO UPDATE SET updated_at = NOW() RETURNING id, active`,
        [v.collection_id, v.grade, v.title, v.subject ?? '', req.user!.id]);
      const l = await client.query(
        `INSERT INTO adapted_lessons (book_id, name) VALUES ($1, $2)
         ON CONFLICT (book_id, lower(name)) DO UPDATE SET updated_at = NOW() RETURNING id, active`,
        [b.rows[0].id, v.lesson]);
      const m = await client.query(
        `INSERT INTO adapted_materials (lesson_id, profile, file_name, original_name, size_bytes, created_by)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
        [l.rows[0].id, v.profile, file!.filename, originalName(file!), file!.size, req.user!.id]);
      // Entra mesmo em item desativado; a resposta avisa para a tela explicar.
      const inactive = !c.rows[0].active ? 'colecao' : !b.rows[0].active ? 'livro' : !l.rows[0].active ? 'licao' : null;
      return { id: m.rows[0].id, inactive };
    });
    res.status(201).json(saved);
  } catch (err) {
    removeFile(ROOT, file?.filename);
    throw err;
  }
}));

router.patch('/:id', staff, route(async (req, res) => {
  const { profile } = parse(materialPatch, req.body);
  const r = await query('UPDATE adapted_materials SET profile = $2 WHERE id = $1 RETURNING id, profile', [req.params.id, profile]);
  if (!r.rows[0]) throw new HttpError(404, 'Material não encontrado.');
  res.json(r.rows[0]);
}));

router.put('/:id/arquivo', staff, onePdf, route(async (req, res) => {
  const file = req.file;
  let old: string;
  try {
    await assertPdf(file);
    old = await withTransaction(async (client) => {
      const cur = await client.query('SELECT file_name FROM adapted_materials WHERE id = $1 FOR UPDATE', [req.params.id]);
      if (!cur.rows[0]) throw new HttpError(404, 'Material não encontrado.');
      await client.query('UPDATE adapted_materials SET file_name = $2, original_name = $3, size_bytes = $4 WHERE id = $1',
        [req.params.id, file!.filename, originalName(file!), file!.size]);
      return cur.rows[0].file_name as string;
    });
  } catch (err) {
    removeFile(ROOT, file?.filename);
    throw err;
  }
  removeFile(ROOT, old);
  res.json({ id: req.params.id, filename: originalName(file!), size_bytes: file!.size });
}));

router.get('/:id/arquivo', route(async (req, res) => {
  const params: unknown[] = [req.params.id];
  const scope = collectionScope(req.user!, params);
  const r = await query(
    `SELECT m.file_name, m.original_name, (b.active AND l.active) AS active
       FROM adapted_materials m
       JOIN adapted_lessons l ON l.id = m.lesson_id
       JOIN adapted_books b ON b.id = l.book_id
       JOIN adapted_collections c ON c.id = b.collection_id
      WHERE m.id = $1 AND ${scope}`, params);
  const m = r.rows[0];
  if (!m || (!m.active && req.user!.role !== 'super_admin')) throw new HttpError(404, 'Material não encontrado.');
  const file = path.join(ROOT, path.basename(m.file_name));
  if (!fs.existsSync(file)) throw new HttpError(404, 'O arquivo deste material não foi encontrado.');
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Length', fs.statSync(file).size);
  res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(m.original_name)}`);
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  streamFile(res, file);
}));

router.delete('/:id', staff, route(async (req, res) => {
  const file = await withTransaction(async (client) => {
    const t = await client.query(
      `SELECT m.lesson_id, l.book_id FROM adapted_materials m JOIN adapted_lessons l ON l.id = m.lesson_id WHERE m.id = $1`, [req.params.id]);
    if (!t.rows[0]) throw new HttpError(404, 'Material não encontrado.');
    const { lesson_id, book_id } = t.rows[0];
    // Trava livro e lição na mesma ordem do envio, para a conferência de vazios.
    await client.query('SELECT 1 FROM adapted_books WHERE id = $1 FOR UPDATE', [book_id]);
    await client.query('SELECT 1 FROM adapted_lessons WHERE id = $1 FOR UPDATE', [lesson_id]);
    const d = await client.query('DELETE FROM adapted_materials WHERE id = $1 RETURNING file_name', [req.params.id]);
    if (!d.rows[0]) throw new HttpError(404, 'Material não encontrado.');
    // Lição sem PDF e livro sem lição saem junto.
    await client.query(
      `DELETE FROM adapted_lessons l WHERE l.id = $1 AND NOT EXISTS (SELECT 1 FROM adapted_materials m WHERE m.lesson_id = l.id)`, [lesson_id]);
    await client.query(
      `DELETE FROM adapted_books b WHERE b.id = $1 AND NOT EXISTS (SELECT 1 FROM adapted_lessons l WHERE l.book_id = b.id)`, [book_id]);
    return d.rows[0].file_name as string;
  });
  removeFile(ROOT, file);
  res.json({ message: 'PDF excluído.' });
}));

export default router;
