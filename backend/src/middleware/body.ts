import express, { Request, Response, NextFunction } from 'express';
import { verifyToken } from '../config/jwt';

// Importar uma planilha com centenas de alunos passa fácil de 100 KB (o padrão do
// Express). O limite maior é só para quem está logado.
const MAX_MB = 5;
const smallJson = express.json();
const largeJson = express.json({ limit: `${MAX_MB}mb` });

function hasValidToken(req: Request): boolean {
  const header = req.headers.authorization;
  if (!header?.startsWith('Bearer ')) return false;
  try { verifyToken(header.split(' ')[1]); return true; } catch { return false; }
}

export function jsonBody(req: Request, res: Response, next: NextFunction): void {
  (hasValidToken(req) ? largeJson : smallJson)(req, res, next);
}

/** Último middleware: erro sem tratamento vira JSON com mensagem (o padrão é uma página HTML). */
export function errorHandler(err: unknown, req: Request, res: Response, next: NextFunction): void {
  if (res.headersSent) { next(err); return; }
  const type = (err as { type?: string })?.type;
  if (type === 'entity.too.large') {
    // Sessão vencida no meio do trabalho: o motivo real é o login, não o tamanho
    if (req.headers.authorization && !hasValidToken(req)) {
      res.status(401).json({ message: 'Sua sessão expirou. Entre de novo.', code: 'TOKEN_INVALID' });
      return;
    }
    res.status(413).json({ message: `Dados grandes demais para enviar de uma vez (limite: ${MAX_MB} MB). Se for uma importação, divida a planilha em partes.` });
    return;
  }
  const status = Number((err as { status?: number })?.status);
  if (status >= 400 && status < 500) {
    res.status(status).json({ message: 'Não foi possível ler os dados enviados.' });
    return;
  }
  console.error(`${req.method} ${req.path}:`, err);
  res.status(500).json({ message: 'Erro interno do servidor.' });
}
