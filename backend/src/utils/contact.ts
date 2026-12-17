// Nome, e-mail e WhatsApp das contas: mesma regra ao criar, editar e importar.

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
// Tamanhos das colunas em schema.sql
const MAX_TEXT = 255;
const MAX_WHATSAPP = 20;

/**
 * Confere só o que foi informado (vazio passa: quem chama decide o que é obrigatório).
 * `of` completa a mensagem: " do diretor". Devolve a mensagem de erro, ou null se estiver ok.
 */
export function contactProblem(
  c: { name?: unknown; email?: unknown; whatsapp?: unknown },
  of = '',
): string | null {
  const text = (v: unknown) => String(v ?? '').trim();
  if (text(c.name).length > MAX_TEXT) return `O nome${of} pode ter no máximo ${MAX_TEXT} caracteres.`;
  const email = text(c.email);
  if (email.length > MAX_TEXT) return `O e-mail${of} pode ter no máximo ${MAX_TEXT} caracteres.`;
  if (email && !EMAIL_RE.test(email)) return `E-mail${of} inválido: ${email}. Confira se está completo, como nome@escola.com.br.`;
  if (text(c.whatsapp).length > MAX_WHATSAPP) return `O WhatsApp${of} pode ter no máximo ${MAX_WHATSAPP} caracteres.`;
  return null;
}
