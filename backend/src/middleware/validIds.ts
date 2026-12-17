import type { Router } from 'express';

// Todos os ids do banco são UUID. Sem esta checagem, um id malformado na URL
// (ex.: /api/alunos/abc/notas) chegava ao Postgres, que recusava o valor, e a
// rota respondia 500 e registrava um erro falso no log.
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ID_PARAMS = ['id', 'itemId', 'stepId'];

/**
 * Responde 404 quando um parâmetro de id da rota não é um UUID.
 * allowMe: aceita "me" no lugar do id quando quem pede é aluno (ex.: /api/alunos/me/notas).
 */
export function rejectInvalidIds(router: Router, opts: { allowMe?: boolean } = {}): void {
  for (const name of ID_PARAMS) {
    router.param(name, (req, res, next, value) => {
      if (typeof value === 'string' && UUID_RE.test(value)) return next();
      if (opts.allowMe && value === 'me' && (req as { user?: { role?: string } }).user?.role === 'aluno') return next();
      res.status(404).json({ message: 'Registro não encontrado.' });
    });
  }
}
