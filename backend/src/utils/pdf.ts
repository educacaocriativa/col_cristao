import fs from 'fs';

/** O arquivo é mesmo um PDF? A marca "%PDF" fica no começo (alguns programas põem bytes antes dela). */
export async function isPdfFile(path: string): Promise<boolean> {
  const fd = await fs.promises.open(path, 'r');
  try {
    const head = Buffer.alloc(1024);
    const { bytesRead } = await fd.read(head, 0, head.length, 0);
    return head.subarray(0, bytesRead).includes('%PDF');
  } finally {
    await fd.close();
  }
}

export const NOT_PDF_MESSAGE = 'O arquivo enviado não é um PDF válido. Abra o arquivo para conferir e envie de novo.';
