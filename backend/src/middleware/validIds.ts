import type { Router } from 'express';

// Todos os ids do banco são UUID. Sem esta checagem, um id malformado na URL
// (ex.: /api/alunos/abc/notas) chegava ao Postgres, que recusava o valor, e a
// rota respondia 500 e registrava um erro falso no log.
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ID_PARAMS = ['id', 'itemId', 'stepId'];

/** Responde 404 quando um parâmetro de id da rota não é um UUID. */
export function rejectInvalidIds(router: Router): void {
  for (const name of ID_PARAMS) {
    router.param(name, (_req, res, next, value) => {
      if (typeof value === 'string' && UUID_RE.test(value)) return next();
      res.status(404).json({ message: 'Registro não encontrado.' });
    });
  }
}
