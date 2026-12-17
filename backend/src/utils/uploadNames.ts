/**
 * Nome original do arquivo enviado. O multer entrega o nome lido como Latin-1;
 * aqui ele volta a ser UTF-8 (acentos certos), sem caracteres de controle nem barras.
 */
export function originalName(file: Express.Multer.File, fallback = 'arquivo.pdf'): string {
  const utf8 = Buffer.from(file.originalname || '', 'latin1').toString('utf8');
  const clean = Array.from(utf8.replace(/[\x00-\x1f\x7f\\/]/g, '_')).slice(0, 200).join('').trim();
  return clean || fallback;
}

/**
 * Cabeçalho Content-Disposition para download com qualquer nome (acentos, "—",
 * aspas curvas, emoji): versão ASCII para navegador antigo + versão UTF-8.
 */
export function attachmentHeader(name: string): string {
  const ascii = name.normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  const utf8 = encodeURIComponent(name).replace(/['()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());
  return `attachment; filename="${ascii}"; filename*=UTF-8''${utf8}`;
}
