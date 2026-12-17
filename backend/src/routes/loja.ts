import { Router, Response } from 'express';
import { query, withTransaction } from '../config/database';
import { authenticate, authorize, AuthRequest } from '../middleware/auth';

const router = Router();
router.use(authenticate);

const MAX_PRICE = 100000;
const MAX_STOCK = 100000;

/** Erro com status HTTP, lançado dentro de transações para virar resposta. */
class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

function sendError(res: Response, err: unknown, fallback: string, tag: string) {
  if (err instanceof HttpError) { res.status(err.status).json({ message: err.message }); return; }
  console.error(tag, err);
  res.status(500).json({ message: fallback });
}

const isSuper = (req: AuthRequest) => req.user!.role === 'super_admin';

/** Valida e normaliza o corpo de criação/edição de produto. */
function parseProduct(body: Record<string, unknown>) {
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  if (!name) throw new HttpError(400, 'Informe o nome do produto.');
  if (name.length > 255) throw new HttpError(400, 'Nome muito longo (máx. 255 caracteres).');

  const description = typeof body.description === 'string' && body.description.trim()
    ? body.description.trim() : null;

  const emojiRaw = typeof body.image_emoji === 'string' ? body.image_emoji.trim() : '';
  const image_emoji = emojiRaw && emojiRaw.length <= 10 ? emojiRaw : '🎁';

  const price = Number(body.coin_price);
  if (!Number.isInteger(price) || price < 1 || price > MAX_PRICE) {
    throw new HttpError(400, `O preço deve ser um número inteiro entre 1 e ${MAX_PRICE} Estelares.`);
  }

  // Vazio/null = ilimitado; 0 = esgotado.
  let stock: number | null = null;
  if (body.stock !== null && body.stock !== undefined && body.stock !== '') {
    const s = Number(body.stock);
    if (!Number.isInteger(s) || s < 0 || s > MAX_STOCK) {
      throw new HttpError(400, `O estoque deve ser um número inteiro entre 0 e ${MAX_STOCK} (vazio = ilimitado).`);
    }
    stock = s;
  }

  return { name, description, image_emoji, coin_price: price, stock };
}

/** Garante que o admin só mexe em produtos da própria unidade. */
async function loadManagedProduct(req: AuthRequest, id: string) {
  const r = await query(`SELECT id, school_id FROM store_products WHERE id = $1`, [id]);
  const p = r.rows[0];
  if (!p) throw new HttpError(404, 'Produto não encontrado.');
  if (!isSuper(req) && p.school_id !== req.user!.schoolId) {
    throw new HttpError(404, 'Produto não encontrado.');
  }
  return p;
}

// GET /api/loja - listar produtos ativos
router.get('/', async (req: AuthRequest, res) => {
  try {
    const { schoolId } = req.user!;
    const result = isSuper(req) && !schoolId
      ? await query(
          `SELECT id, name, description, image_emoji, coin_price, stock, active, created_at
           FROM store_products WHERE active = true ORDER BY coin_price ASC`)
      : await query(
          `SELECT id, name, description, image_emoji, coin_price, stock, active, created_at
           FROM store_products
           WHERE (school_id = $1 OR school_id IS NULL) AND active = true
           ORDER BY coin_price ASC`,
          [schoolId]
        );
    res.json(result.rows);
  } catch (err) {
    sendError(res, err, 'Erro ao listar produtos.', 'GET /loja:');
  }
});

// POST /api/loja - admin cria produto
router.post('/', authorize('admin', 'super_admin'), async (req: AuthRequest, res) => {
  try {
    const { schoolId } = req.user!;
    if (!schoolId && !isSuper(req)) throw new HttpError(400, 'Usuário sem unidade vinculada.');
    const p = parseProduct(req.body ?? {});
    const result = await query(
      `INSERT INTO store_products (school_id, name, description, image_emoji, coin_price, stock)
       VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
      [schoolId || null, p.name, p.description, p.image_emoji, p.coin_price, p.stock]
    );
    res.status(201).json({ id: result.rows[0].id });
  } catch (err) {
    sendError(res, err, 'Erro ao criar produto.', 'POST /loja:');
  }
});

// PUT /api/loja/:id
router.put('/:id', authorize('admin', 'super_admin'), async (req: AuthRequest, res) => {
  try {
    await loadManagedProduct(req, String(req.params.id));
    const p = parseProduct(req.body ?? {});
    const active = req.body?.active ?? true;
    await query(
      `UPDATE store_products SET name=$1, description=$2, image_emoji=$3, coin_price=$4, stock=$5, active=$6, updated_at=NOW()
       WHERE id=$7`,
      [p.name, p.description, p.image_emoji, p.coin_price, p.stock, active !== false, req.params.id]
    );
    res.json({ message: 'Produto atualizado.' });
  } catch (err) {
    sendError(res, err, 'Erro ao atualizar produto.', 'PUT /loja/:id:');
  }
});

// DELETE /api/loja/:id (remoção lógica; pedidos antigos continuam visíveis)
router.delete('/:id', authorize('admin', 'super_admin'), async (req: AuthRequest, res) => {
  try {
    await loadManagedProduct(req, String(req.params.id));
    await query(`UPDATE store_products SET active = false, updated_at = NOW() WHERE id = $1`, [req.params.id]);
    res.json({ message: 'Produto removido.' });
  } catch (err) {
    sendError(res, err, 'Erro ao remover produto.', 'DELETE /loja/:id:');
  }
});

// POST /api/loja/:id/comprar - aluno compra produto (transação com trava)
router.post('/:id/comprar', authorize('aluno'), async (req: AuthRequest, res) => {
  try {
    const { id: userId, schoolId } = req.user!;
    const productId = String(req.params.id);

    const out = await withTransaction(async (db) => {
      // Trava o produto: dois pedidos simultâneos do último item não passam juntos.
      const prod = await db.query(
        `SELECT id, name, coin_price, stock, school_id FROM store_products
         WHERE id = $1 AND active = true FOR UPDATE`,
        [productId]
      );
      const product = prod.rows[0];
      if (!product || (product.school_id && product.school_id !== schoolId)) {
        throw new HttpError(404, 'Produto não encontrado.');
      }
      const price = Number(product.coin_price);
      // O aluno confirmou o preço que viu na tela: se mudou, ele precisa confirmar de novo.
      const seen = req.body?.coin_price;
      if (seen !== undefined && seen !== null && Number(seen) !== price) {
        throw new HttpError(409, `O preço de "${product.name}" mudou para ${price} Estelares. Confira e confirme a compra de novo.`);
      }
      if (product.stock !== null && Number(product.stock) <= 0) {
        throw new HttpError(409, 'Produto esgotado.');
      }

      // Trava o saldo do aluno: dois cliques rápidos não gastam a mesma moeda duas vezes.
      const coins = await db.query(
        `SELECT balance FROM student_coins WHERE user_id = $1 FOR UPDATE`,
        [userId]
      );
      const balance = Number(coins.rows[0]?.balance ?? 0);
      if (balance < price) {
        throw new HttpError(400, `Saldo insuficiente: você tem ${balance} e o produto custa ${price} Estelares.`);
      }

      await db.query(
        `UPDATE student_coins SET balance = balance - $1, updated_at = NOW() WHERE user_id = $2`,
        [price, userId]
      );
      const purchase = await db.query(
        `INSERT INTO store_purchases (product_id, student_id, coins_spent) VALUES ($1,$2,$3) RETURNING id`,
        [productId, userId, price]
      );
      await db.query(
        `INSERT INTO coin_transactions (user_id, amount, reason, reference_id, description)
         VALUES ($1, $2, 'purchase', $3, $4)`,
        [userId, -price, purchase.rows[0].id, `Compra: ${product.name}`]
      );
      if (product.stock !== null) {
        await db.query(`UPDATE store_products SET stock = stock - 1, updated_at = NOW() WHERE id = $1`, [productId]);
      }
      return { name: product.name as string, price, balance: balance - price };
    });

    res.json({ message: `${out.name} adquirido com sucesso!`, coinsSpent: out.price, balance: out.balance });
  } catch (err) {
    sendError(res, err, 'Erro ao realizar compra.', 'POST /loja/:id/comprar:');
  }
});

// GET /api/loja/compras - histórico de compras do aluno
router.get('/compras', authorize('aluno'), async (req: AuthRequest, res) => {
  try {
    const { id: userId } = req.user!;
    const result = await query(
      `SELECT sp.id, sp.coins_spent, sp.status, sp.purchased_at,
              p.name, p.name AS product_name, p.image_emoji
       FROM store_purchases sp
       JOIN store_products p ON p.id = sp.product_id
       WHERE sp.student_id = $1
       ORDER BY sp.purchased_at DESC`,
      [userId]
    );
    res.json(result.rows);
  } catch (err) {
    sendError(res, err, 'Erro ao buscar compras.', 'GET /loja/compras:');
  }
});

// GET /api/loja/admin/compras - pedidos dos alunos da unidade
router.get('/admin/compras', authorize('admin', 'super_admin'), async (req: AuthRequest, res) => {
  try {
    const { schoolId } = req.user!;
    const allSchools = isSuper(req) && !schoolId;
    const result = await query(
      `SELECT sp.id, sp.coins_spent, sp.status, sp.purchased_at,
              p.name AS product_name, p.image_emoji,
              u.name AS student_name
       FROM store_purchases sp
       JOIN store_products p ON p.id = sp.product_id
       JOIN users u ON u.id = sp.student_id
       WHERE ($1::boolean OR u.school_id = $2)
       ORDER BY (sp.status = 'pending') DESC, sp.purchased_at DESC`,
      [allSchools, schoolId || null]
    );
    res.json(result.rows);
  } catch (err) {
    sendError(res, err, 'Erro ao buscar compras.', 'GET /loja/admin/compras:');
  }
});

/** Trava um pedido pendente da unidade do admin. */
async function lockPendingPurchase(db: import('pg').PoolClient, req: AuthRequest, purchaseId: string) {
  const r = await db.query(
    `SELECT sp.id, sp.status, sp.coins_spent, sp.student_id, sp.product_id, u.school_id
     FROM store_purchases sp JOIN users u ON u.id = sp.student_id
     WHERE sp.id = $1 FOR UPDATE OF sp`,
    [purchaseId]
  );
  const pur = r.rows[0];
  if (!pur || (!isSuper(req) && pur.school_id !== req.user!.schoolId)) {
    throw new HttpError(404, 'Pedido não encontrado.');
  }
  if (pur.status !== 'pending') {
    throw new HttpError(409, pur.status === 'delivered' ? 'Este pedido já foi entregue.' : 'Este pedido já foi cancelado.');
  }
  return pur;
}

// PUT /api/loja/admin/compras/:id/entregar - admin marca como entregue
router.put('/admin/compras/:id/entregar', authorize('admin', 'super_admin'), async (req: AuthRequest, res) => {
  try {
    await withTransaction(async (db) => {
      await lockPendingPurchase(db, req, String(req.params.id));
      await db.query(`UPDATE store_purchases SET status = 'delivered' WHERE id = $1`, [req.params.id]);
    });
    res.json({ message: 'Compra marcada como entregue.' });
  } catch (err) {
    sendError(res, err, 'Erro ao marcar entrega.', 'PUT /loja/admin/compras/:id/entregar:');
  }
});

// PUT /api/loja/admin/compras/:id/cancelar - cancela, devolve Estelares e repõe estoque
router.put('/admin/compras/:id/cancelar', authorize('admin', 'super_admin'), async (req: AuthRequest, res) => {
  try {
    const refunded = await withTransaction(async (db) => {
      const pur = await lockPendingPurchase(db, req, String(req.params.id));
      const amount = Number(pur.coins_spent);
      await db.query(`UPDATE store_purchases SET status = 'cancelled' WHERE id = $1`, [pur.id]);
      // Devolução não conta como "ganho" (total_earned fica igual).
      await db.query(
        `INSERT INTO student_coins (user_id, balance, total_earned) VALUES ($1, $2, 0)
         ON CONFLICT (user_id) DO UPDATE SET balance = student_coins.balance + $2, updated_at = NOW()`,
        [pur.student_id, amount]
      );
      const prod = await db.query(
        `UPDATE store_products SET stock = stock + 1, updated_at = NOW()
         WHERE id = $1 AND stock IS NOT NULL RETURNING name`,
        [pur.product_id]
      );
      const nameRow = prod.rows[0] ?? (await db.query(`SELECT name FROM store_products WHERE id = $1`, [pur.product_id])).rows[0];
      await db.query(
        `INSERT INTO coin_transactions (user_id, amount, reason, reference_id, description)
         VALUES ($1, $2, 'refund', $3, $4)`,
        [pur.student_id, amount, pur.id, `Estorno: ${nameRow?.name ?? 'pedido cancelado'}`]
      );
      return amount;
    });
    res.json({ message: `Pedido cancelado. ${refunded} Estelares devolvidos ao aluno.`, refunded });
  } catch (err) {
    sendError(res, err, 'Erro ao cancelar pedido.', 'PUT /loja/admin/compras/:id/cancelar:');
  }
});

export default router;
