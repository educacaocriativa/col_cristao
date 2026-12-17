import fs from 'fs';
import path from 'path';
import { Readable } from 'stream';
import { pipeline } from 'stream/promises';
import type { Response } from 'express';
import dotenv from 'dotenv';
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { Upload } from '@aws-sdk/lib-storage';

dotenv.config();

/**
 * Onde ficam os arquivos enviados (livros, materiais, provas e materiais adaptados).
 *
 * Com S3_BUCKET: no S3, em <pasta>/<arquivo>. O disco só guarda o arquivo
 * durante o envio. Assim o servidor pode ser recriado sem perder nada.
 * Sem S3_BUCKET: no disco, em UPLOADS_DIR/<pasta>/<arquivo> (desenvolvimento).
 *
 * As credenciais da AWS vêm do papel (IAM role) do servidor: nada de chave no .env.
 */
export type UploadFolder = 'books' | 'materials' | 'provas' | 'adapted-materials' | 'adapted-materials/covers';

const BUCKET = (process.env.S3_BUCKET || '').trim();
// O padrão do SDK são 50 conexões; com uma turma inteira abrindo livros, o resto ficaria na fila.
const s3 = BUCKET ? new S3Client({ requestHandler: { httpsAgent: { maxSockets: 500 } } }) : null;

/** Pasta local em que o multer grava o arquivo recebido (cria se não existir). */
export function uploadDir(folder: UploadFolder): string {
  const dir = path.resolve(process.env.UPLOADS_DIR || './uploads', folder);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

const localPath = (folder: UploadFolder, name: string) => path.join(uploadDir(folder), path.basename(name));
const s3Key = (folder: UploadFolder, name: string) => `${folder}/${path.basename(name)}`;

const removeLocal = (folder: UploadFolder, name: string) =>
  fs.promises.unlink(localPath(folder, name)).catch(() => {});

/** Guarda em definitivo o arquivo que o multer acabou de receber. Chamar antes de gravar no banco. */
export async function storeUpload(folder: UploadFolder, file: Express.Multer.File): Promise<void> {
  if (!s3) return;
  try {
    await new Upload({
      client: s3,
      params: {
        Bucket: BUCKET,
        Key: s3Key(folder, file.filename),
        Body: fs.createReadStream(file.path),
        ContentType: file.mimetype,
      },
    }).done();
  } catch (err) {
    console.error('[arquivos] falha ao enviar para o S3:', err);
    throw new Error('Não foi possível guardar o arquivo. Tente novamente.');
  }
  await removeLocal(folder, file.filename);
}

/** Guarda um arquivo pequeno que está na memória (fotos de capa). Chamar antes de gravar no banco. */
export async function storeBuffer(folder: UploadFolder, name: string, content: Buffer, contentType: string): Promise<void> {
  if (!s3) { await fs.promises.writeFile(localPath(folder, name), content); return; }
  await s3.send(new PutObjectCommand({ Bucket: BUCKET, Key: s3Key(folder, name), Body: content, ContentType: contentType }));
}

/** Apaga o arquivo. Falha não interrompe quem chamou: só vai para o log. */
export async function removeUpload(folder: UploadFolder, name: string | null | undefined): Promise<void> {
  if (!name) return;
  await removeLocal(folder, name);
  if (!s3) return;
  try {
    await s3.send(new DeleteObjectCommand({ Bucket: BUCKET, Key: s3Key(folder, name) }));
  } catch (err) {
    console.error('[arquivos] falha ao apagar do S3:', err);
  }
}

export interface StoredFile {
  stream: Readable;
  size?: number;
}

/** Abre o arquivo para leitura, ou devolve null se ele não existir. */
export async function openUpload(folder: UploadFolder, name: string): Promise<StoredFile | null> {
  if (!s3) {
    const stat = await fs.promises.stat(localPath(folder, name)).catch(() => null);
    return stat ? { stream: fs.createReadStream(localPath(folder, name)), size: stat.size } : null;
  }
  try {
    const obj = await s3.send(new GetObjectCommand({ Bucket: BUCKET, Key: s3Key(folder, name) }));
    return { stream: obj.Body as Readable, size: obj.ContentLength };
  } catch (err) {
    if ((err as { name?: string }).name === 'NoSuchKey') return null;
    throw err;
  }
}

/** Envia o arquivo na resposta. Os cabeçalhos já devem ter sido definidos. */
export async function sendUpload(res: Response, file: StoredFile): Promise<void> {
  if (file.size !== undefined) res.setHeader('Content-Length', file.size);
  try {
    await pipeline(file.stream, res);
  } catch (err) {
    // Fechar a aba no meio do carregamento é normal; o resto interessa.
    if ((err as NodeJS.ErrnoException).code !== 'ERR_STREAM_PREMATURE_CLOSE') {
      console.error('[arquivos] falha ao enviar arquivo:', err);
    }
  }
}
