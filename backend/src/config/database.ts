import { Pool, PoolClient } from 'pg';
import dotenv from 'dotenv';

dotenv.config();

export const pool = new Pool({
  host: process.env.DB_HOST || 'localhost',
  port: parseInt(process.env.DB_PORT || '5432'),
  database: process.env.DB_NAME || 'colegio_cristao',
  user: process.env.DB_USER || 'postgres',
  password: process.env.DB_PASSWORD || 'postgres',
  max: 20,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 2000,
});

// Conexão ociosa derrubada pelo banco (reinício, manutenção, rede): o pg emite
// 'error' no pool. Sem este tratamento o processo inteiro cai. A conexão ruim é
// descartada pelo pool e a próxima consulta abre uma nova.
pool.on('error', (err) => {
  console.error('[banco] conexão ociosa perdida (o pool reconecta sozinho):', err.message);
});

export const query = (text: string, params?: unknown[]) => pool.query(text, params);

/**
 * Executa `fn` numa transação: grava tudo se `fn` terminar, desfaz tudo se lançar erro.
 * Use o `client` recebido para todas as queries que devem fazer parte da transação.
 */
export async function withTransaction<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}
