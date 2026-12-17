import { clearSession, rememberEndReason, getToken, isDemoSession, isImpersonating, replaceToken, stopImpersonation, updateStoredUser } from './auth';
import { getDemoMockFor } from './demoMocks';
import { notify } from "@/app/_lib/notify";
import type { PeiDetail, PeiList } from './pei';
import type { AdaptedCatalog, AdaptedCollection, AdaptedInactive, AdaptedSchool } from './materiaisAdaptados';
import type { AdaptStudent, BankFilters, BankPage, ExamDetail, ExamPackage, ExamHeader, ExamListRow, ExamOptions, ExamQuestion, GenRequest, GenResult, ImportResult } from './construtorProvas';

const BASE = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3001';

export const DEMO_READONLY_MESSAGE =
  'Você precisa estar logado para realizar essa operação';

// A unidade do usuário (ou a própria conta) foi desativada com ele logado:
// encerra a sessão. Se era o super admin "acessando como" outra pessoa, volta
// para a conta do super admin em vez de deslogar.
let endingSession = false;
function endInactiveSession(motivo: 'unidade-inativa' | 'conta-inativa' | 'sessao-expirada'): void {
  if (typeof window === 'undefined' || endingSession) return;
  endingSession = true;
  if (isImpersonating()) {
    stopImpersonation();
    // Recarga completa de propósito: zera todo o estado da sessão que caiu.
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    window.location.href = '/dashboard/general/unidades';
  } else {
    clearSession();
    rememberEndReason(motivo);
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    window.location.href = `/login?motivo=${motivo}`;
  }
}

// Trocar a própria senha invalida o token atual e devolve um novo. Enquanto a
// troca acontece, outra chamada com o token antigo não pode encerrar a sessão.
let renewingToken = 0;
async function keepSession<T>(call: () => Promise<T>): Promise<T> {
  renewingToken++;
  try {
    const res = await call();
    const token = (res as { token?: string } | undefined)?.token;
    if (token) replaceToken(token);
    return res;
  } finally {
    renewingToken--;
  }
}

/** Resposta de erro sem mensagem nossa (ex.: recusada pelo nginx antes de chegar ao servidor). */
const httpMessage = (status: number) =>
  status === 413 ? 'Dados grandes demais para enviar de uma vez.' : `HTTP ${status}`;

/** Erro do servidor: além da mensagem, o código e os dados da resposta, para telas que precisam decidir. */
export class ApiError extends Error {
  constructor(message: string, readonly code?: string, readonly data: Record<string, unknown> = {}) { super(message); }
}

// ── Core fetch wrapper ────────────────────────────────────────
async function apiFetch<T = unknown>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  // ── Modo demo: intercepta sem bater no backend ──
  if (isDemoSession()) {
    const method = (options.method ?? 'GET').toUpperCase();

    // Qualquer mutação em demo bloqueia com alert padronizado
    if (method !== 'GET') {
      if (typeof window !== 'undefined') {
        notify(DEMO_READONLY_MESSAGE);
      }
      throw new Error('DEMO_READONLY');
    }

    // GET → retorna mock mapeado para o path
    return Promise.resolve(getDemoMockFor(path) as T);
  }

  const token = getToken();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(options.headers as Record<string, string>),
  };
  if (token) headers['Authorization'] = `Bearer ${token}`;

  const res = await fetch(`${BASE}${path}`, { ...options, headers });

  if (!res.ok) {
    const err = await res.json().catch(() => ({ message: httpMessage(res.status) }));
    if (res.status === 403 && err.code === 'SCHOOL_INACTIVE') endInactiveSession('unidade-inativa');
    if (res.status === 403 && err.code === 'ACCOUNT_INACTIVE') endInactiveSession('conta-inativa');
    if (res.status === 401 && err.code === 'TOKEN_INVALID' && !renewingToken && token === getToken()) endInactiveSession('sessao-expirada');
    // Senha inicial/provisória da equipe: só segue depois de trocar
    if (res.status === 403 && err.code === 'PASSWORD_CHANGE_REQUIRED' && typeof window !== 'undefined'
        && !window.location.pathname.startsWith('/trocar-senha')) {
      updateStoredUser({ mustChangePassword: true });
      // Recarga completa de propósito (fora de componente, sem router).
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination
      window.location.href = '/trocar-senha';
    }
    throw new ApiError(err.message || `HTTP ${res.status}`, err.code, err);
  }

  // 204 No Content
  if (res.status === 204) return undefined as T;
  return res.json() as Promise<T>;
}

export const api = {
  get: <T = unknown>(path: string) =>
    apiFetch<T>(path),

  post: <T = unknown>(path: string, body: unknown) =>
    apiFetch<T>(path, { method: 'POST', body: JSON.stringify(body) }),

  put: <T = unknown>(path: string, body: unknown) =>
    apiFetch<T>(path, { method: 'PUT', body: JSON.stringify(body) }),

  patch: <T = unknown>(path: string, body: unknown) =>
    apiFetch<T>(path, { method: 'PATCH', body: JSON.stringify(body) }),

  delete: <T = unknown>(path: string) =>
    apiFetch<T>(path, { method: 'DELETE' }),
};

interface ImportRow { row: number; name: string; success: boolean; error?: string }
const IMPORT_BATCH = 100;

/**
 * Importação de pessoas em lotes: cada cadastro leva um tempo (a senha é protegida um a um)
 * e uma planilha grande passaria do tempo máximo do servidor. Se um lote falhar no meio, o
 * que já entrou continua no resultado (com as senhas) e o resto aparece como não importado.
 */
async function importInBatches(path: string, key: string, rows: unknown[]) {
  const results: ImportRow[] = [];
  for (let start = 0; start < rows.length; start += IMPORT_BATCH) {
    const batch = rows.slice(start, start + IMPORT_BATCH);
    try {
      const res = await api.post<{ results: ImportRow[] }>(path, { [key]: batch });
      results.push(...res.results.map((r) => ({ ...r, row: r.row + start })));
    } catch (err) {
      if (start === 0) throw err;
      rows.slice(start).forEach((r, i) => results.push({
        row: start + i + 1, name: (r as { name?: string }).name || `Linha ${start + i + 1}`, success: false,
        // O servidor pode ter gravado parte deste lote antes da falha
        error: i < batch.length
          ? 'Falha no envio. Confira na lista se entrou antes de importar de novo.'
          : 'Não enviado por causa da falha anterior. Importe de novo a partir daqui.',
      }));
      break;
    }
  }
  return { results, successCount: results.filter((r) => r.success).length, totalCount: rows.length };
}

// ── Typed helpers ─────────────────────────────────────────────

// Auth
export const authApi = {
  me: () => api.get('/api/auth/me'),
  changePassword: (current_password: string, new_password: string) =>
    keepSession(() => api.post('/api/auth/change-password', { current_password, new_password })),
};

// Turmas
export const turmasApi = {
  list: (params?: Record<string, string>) =>
    api.get(`/api/turmas${toQuery(params)}`),
  create: (body: unknown) =>
    api.post('/api/turmas', body),
  importBulk: (turmas: unknown[], academic_year: number) =>
    api.post('/api/turmas/import', { turmas, academic_year }),
  addSubjects: (classId: string, subject_ids: string[]) =>
    api.post(`/api/turmas/${classId}/add-subjects`, { subject_ids }),
  /** Direção: disciplinas da turma com o professor de cada uma, e o que dá para escolher. */
  getDisciplinas: (classId: string) =>
    api.get(`/api/turmas/${classId}/disciplinas`),
  /** Define, troca ou tira (null) o professor da disciplina nesta turma. */
  setDisciplinaProfessor: (classId: string, subjectId: string, teacher_id: string | null) =>
    api.put(`/api/turmas/${classId}/disciplinas/${subjectId}`, { teacher_id }),
  removeDisciplina: (classId: string, subjectId: string) =>
    api.delete(`/api/turmas/${classId}/disciplinas/${subjectId}`),
  assignProfessor: (classId: string, userId: string, subject_ids: string[]) =>
    api.post(`/api/turmas/${classId}/add-professor`, { user_id: userId, subject_ids }),
  update: (id: string, body: unknown) =>
    api.put(`/api/turmas/${id}`, body),
  remove: (id: string) =>
    api.delete(`/api/turmas/${id}`),
  setStatus: (id: string, active: boolean) =>
    api.patch(`/api/turmas/${id}/status`, { active }),
  get: (id: string) =>
    api.get(`/api/turmas/${id}`),
  addAluno: (classId: string, userId: string) =>
    api.post(`/api/turmas/${classId}/add-aluno`, { user_id: userId }),
  removeAluno: (classId: string, userId: string) =>
    api.post(`/api/turmas/${classId}/remove-aluno`, { user_id: userId }),
  addPedagogico: (classId: string, userId: string) =>
    api.post(`/api/turmas/${classId}/add-pedagogico`, { user_id: userId }),
  addProfessor: (classId: string, userId: string) =>
    api.post(`/api/turmas/${classId}/add-professor`, { user_id: userId }),
  getAlunos: (id: string) =>
    api.get(`/api/turmas/${id}/alunos`),
  getChamada: (id: string, params?: Record<string, string>) =>
    api.get(`/api/turmas/${id}/chamada${toQuery(params)}`),
  getChamadaHistorico: (id: string, params?: Record<string, string>) =>
    api.get(`/api/turmas/${id}/chamada/historico${toQuery(params)}`),
  saveChamada: (id: string, body: unknown) =>
    api.post(`/api/turmas/${id}/chamada`, body),
  deleteChamada: (id: string, params: { date: string; subject_id: string }) =>
    api.delete(`/api/turmas/${id}/chamada${toQuery(params)}`),
  getNotas: (id: string, params?: Record<string, string>) =>
    api.get(`/api/turmas/${id}/notas${toQuery(params)}`),
};

// Alunos
export const alunosApi = {
  list: (params?: Record<string, string>) =>
    api.get(`/api/alunos${toQuery(params)}`),
  matricular: (body: unknown) =>
    api.post('/api/alunos/matricular', body),
  importBulk: (alunos: unknown[]) =>
    importInBatches('/api/alunos/import-bulk', 'alunos', alunos),
  update: (id: string, body: unknown) =>
    api.put(`/api/alunos/${id}`, body),
  /** Responsável: todos os filhos vinculados à conta (pelo e-mail da mãe/pai). */
  getFilhos: () =>
    api.get('/api/alunos/filhos'),
  /** Admin: cria a conta de acesso da mãe ou do pai a partir do e-mail cadastrado. */
  criarResponsavel: (id: string, which: 'mae' | 'pai') =>
    api.post(`/api/alunos/${id}/responsavel`, { which }),
  /** Admin: gera nova senha para o responsável (mãe/pai) que já tem acesso. */
  novaSenhaResponsavel: (id: string, which: 'mae' | 'pai') =>
    api.post(`/api/alunos/${id}/responsavel/nova-senha`, { which }),
  /** Anos letivos com notas ou chamadas, do mais recente para o mais antigo. */
  getAnos: (id: string) =>
    api.get(`/api/alunos/${id}/anos`) as Promise<number[]>,
  /** Notas de um ano letivo (sem `year`: o mais recente com dados). */
  getNotas: (id: string, year?: number | null) =>
    api.get(`/api/alunos/${id}/notas${toQuery(year ? { year: String(year) } : undefined)}`),
  /** Frequência de um ano letivo (sem `year`: o mais recente com dados). */
  getFrequencia: (id: string, year?: number | null) =>
    api.get(`/api/alunos/${id}/frequencia${toQuery(year ? { year: String(year) } : undefined)}`),
  /** Disciplinas das turmas ativas do aluno (inclusive sem nota). */
  getDisciplinas: (id: string) =>
    api.get(`/api/alunos/${id}/disciplinas`),
  getAtividades: (id: string) =>
    api.get(`/api/alunos/${id}/atividades`),
};

// Atividades
export const atividadesApi = {
  list: (params?: Record<string, string>) =>
    api.get(`/api/atividades${toQuery(params)}`),
  get: (id: string) =>
    api.get(`/api/atividades/${id}`),
  create: (body: unknown) =>
    api.post('/api/atividades', body),
  update: (id: string, body: unknown) =>
    api.put(`/api/atividades/${id}`, body),
  gerarQuestoes: (body: unknown) =>
    api.post('/api/atividades/gerar-questoes', body),
  iniciar: (id: string) =>
    api.post(`/api/atividades/${id}/iniciar`, {}) as Promise<{ started_at: string; time_left_seconds: number | null }>,
  submeter: (id: string, body: unknown) =>
    api.post(`/api/atividades/${id}/submeter`, body),
  delete: (id: string) =>
    api.delete(`/api/atividades/${id}`),
};

// Materiais
export const materiaisApi = {
  list: (params?: Record<string, string>) =>
    api.get(`/api/materiais${toQuery(params)}`),
  create: (body: unknown) =>
    api.post('/api/materiais', body),
  delete: (id: string) =>
    api.delete(`/api/materiais/${id}`),
  /** Disciplinas em que o usuário pode publicar material. */
  disciplinas: () =>
    api.get('/api/materiais/disciplinas'),
  /** Envia um PDF (FormData com file, title, subject_id, bimester?, description?). */
  upload: async (form: FormData) => {
    if (isDemoSession()) {
      if (typeof window !== 'undefined') notify(DEMO_READONLY_MESSAGE);
      throw new Error('DEMO_READONLY');
    }
    const token = getToken();
    const headers: Record<string, string> = {};
    if (token) headers['Authorization'] = `Bearer ${token}`;
    const res = await fetch(`${BASE}/api/materiais/upload`, { method: 'POST', body: form, headers });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ message: httpMessage(res.status) }));
      throw new Error(err.message || `HTTP ${res.status}`);
    }
    return res.json();
  },
  fileUrl: (id: string) => `${BASE}/api/materiais/${id}/file`,
};

// Painel inicial
export const painelApi = {
  professor: () =>
    api.get('/api/painel/professor'),
  aluno: () =>
    api.get('/api/painel/aluno'),
  admin: (params?: Record<string, string>) =>
    api.get(`/api/painel/admin${toQuery(params)}`),
  rede: () =>
    api.get('/api/painel/rede'),
};

// Comunicados
export const comunicadosApi = {
  list: (params?: Record<string, string>) =>
    api.get(`/api/comunicados${toQuery(params)}`),
  create: (body: unknown) =>
    api.post('/api/comunicados', body),
  delete: (id: string) =>
    api.delete(`/api/comunicados/${id}`),
};

// Social
export const socialApi = {
  getPosts: (params?: Record<string, string>) =>
    api.get(`/api/social/posts${toQuery(params)}`),
  createPost: (body: unknown) =>
    api.post('/api/social/posts', body),
  like: (id: string) =>
    api.post(`/api/social/posts/${id}/like`, {}),
  comment: (id: string, body: unknown) =>
    api.post(`/api/social/posts/${id}/comentarios`, body),
  deletePost: (id: string) =>
    api.delete(`/api/social/posts/${id}`),
  deleteComment: (id: string) =>
    api.delete(`/api/social/comentarios/${id}`),
  moderar: (id: string, body: unknown) =>
    api.post(`/api/social/posts/${id}/moderar`, body),
  /** Turmas que o usuário acompanha no canal + se pode moderar / se é só leitura. */
  turmas: () =>
    api.get('/api/social/turmas'),
  /** Fila de publicações e comentários aguardando aprovação (equipe). */
  moderacao: (params?: Record<string, string>) =>
    api.get(`/api/social/moderacao${toQuery(params)}`),
  moderarComentario: (id: string, body: unknown) =>
    api.post(`/api/social/comentarios/${id}/moderar`, body),
};

// Diário
export const diarioApi = {
  list: (params?: Record<string, string>) =>
    api.get(`/api/diario${toQuery(params)}`),
  create: (body: unknown) =>
    api.post('/api/diario', body),
  update: (id: string, body: unknown) =>
    api.put(`/api/diario/${id}`, body),
  delete: (id: string) =>
    api.delete(`/api/diario/${id}`),
};

// Calendário
export const calendarApi = {
  list: (params?: Record<string, string>) =>
    api.get(`/api/calendar${toQuery(params)}`),
  create: (body: unknown) =>
    api.post('/api/calendar', body),
  update: (id: string, body: unknown) =>
    api.put(`/api/calendar/${id}`, body),
  delete: (id: string) =>
    api.delete(`/api/calendar/${id}`),
};

// Relatórios
export const relatoriosApi = {
  desempenho: (params?: Record<string, string>) =>
    api.get(`/api/relatorios/desempenho${toQuery(params)}`),
  bncc: (params?: Record<string, string>) =>
    api.get(`/api/relatorios/bncc${toQuery(params)}`),
  frequencia: (params?: Record<string, string>) =>
    api.get(`/api/relatorios/frequencia${toQuery(params)}`),
};

// Usuários (super admin / admin)
export const usuariosApi = {
  list: (params?: Record<string, string>) =>
    api.get(`/api/usuarios${toQuery(params)}`),
  create: (body: unknown) =>
    api.post('/api/usuarios', body),
  importBulk: (usuarios: unknown[]) =>
    importInBatches('/api/usuarios/import', 'usuarios', usuarios),
  update: (id: string, body: unknown) =>
    keepSession(() => api.put(`/api/usuarios/${id}`, body)),
  delete: (id: string) =>
    api.delete(`/api/usuarios/${id}`),
  /** Admin geral: traz de volta um usuário removido. */
  restore: (id: string) =>
    api.post(`/api/usuarios/${id}/restaurar`, {}),
};

// Trilhas de Aprendizagem
export const trilhasApi = {
  list: (params?: Record<string, string>) =>
    api.get(`/api/trilhas${toQuery(params)}`),
  get: (id: string) =>
    api.get(`/api/trilhas/${id}`),
  create: (body: unknown) =>
    api.post('/api/trilhas', body),
  update: (id: string, body: unknown) =>
    api.put(`/api/trilhas/${id}`, body),
  delete: (id: string) =>
    api.delete(`/api/trilhas/${id}`),
  addStep: (trailId: string, body: unknown) =>
    api.post(`/api/trilhas/${trailId}/steps`, body),
  updateStep: (trailId: string, stepId: string, body: unknown) =>
    api.put(`/api/trilhas/${trailId}/steps/${stepId}`, body),
  deleteStep: (trailId: string, stepId: string) =>
    api.delete(`/api/trilhas/${trailId}/steps/${stepId}`),
  completarStep: (trailId: string, stepId: string) =>
    api.post(`/api/trilhas/${trailId}/steps/${stepId}/completar`, {}),  /** Turma + disciplina em que o usuário pode criar trilha. */
  opcoes: () =>
    api.get('/api/trilhas/opcoes'),
};

// Moedas (Estelares)
export const coinsApi = {
  getBalance: () =>
    api.get('/api/coins'),
  getRanking: () =>
    api.get('/api/coins/ranking'),
};

// Loja Galáctica
export const lojaApi = {
  list: () =>
    api.get('/api/loja'),
  create: (body: unknown) =>
    api.post('/api/loja', body),
  update: (id: string, body: unknown) =>
    api.put(`/api/loja/${id}`, body),
  delete: (id: string) =>
    api.delete(`/api/loja/${id}`),
  /** coinPrice = preço mostrado ao aluno; se tiver mudado, a compra é recusada. */
  comprar: (id: string, coinPrice: number) =>
    api.post(`/api/loja/${id}/comprar`, { coin_price: coinPrice }),
  getCompras: () =>
    api.get('/api/loja/compras'),
  getAdminCompras: () =>
    api.get('/api/loja/admin/compras'),
  entregar: (id: string) =>
    api.put(`/api/loja/admin/compras/${id}/entregar`, {}),
  cancelar: (id: string) =>
    api.put(`/api/loja/admin/compras/${id}/cancelar`, {}),
};

// Cronograma
export const scheduleApi = {
  get: (classId: string) =>
    api.get(`/api/schedule?class_id=${classId}`),
  /** Aulas em que o professor já está em outra turma no mesmo horário (não grava nada). */
  conflitos: (classId: string, slots: unknown[]) =>
    api.post('/api/schedule/conflitos', { class_id: classId, slots }) as Promise<{ teacher_name: string; class_name: string; day_of_week: number; period: number }[]>,
  save: (classId: string, academicYearId: string | null, slots: unknown[]) =>
    api.post('/api/schedule', { class_id: classId, academic_year_id: academicYearId, slots }),
  frequencia: (classId: string, bimester: number) =>
    api.get(`/api/schedule/frequencia?class_id=${classId}&bimester=${bimester}`),
  week: () =>
    api.get('/api/schedule/week'),
};

// Avaliações (grade items)
export const gradeItemsApi = {
  list: (classId: string, params?: Record<string, string>) =>
    api.get(`/api/turmas/${classId}/grade-items${toQuery(params)}`),
  create: (classId: string, body: unknown) =>
    api.post(`/api/turmas/${classId}/grade-items`, body),
  update: (classId: string, itemId: string, body: unknown) =>
    api.put(`/api/turmas/${classId}/grade-items/${itemId}`, body),
  delete: (classId: string, itemId: string) =>
    api.delete(`/api/turmas/${classId}/grade-items/${itemId}`),
  saveScores: (classId: string, itemId: string, scores: unknown[]) =>
    api.post(`/api/turmas/${classId}/grade-items/${itemId}/scores`, { scores }),
  activitiesForGrading: (classId: string, params?: Record<string, string>) =>
    api.get(`/api/turmas/${classId}/activities-for-grading${toQuery(params)}`),
};

// Escolas (super_admin)
export const schoolsApi = {
  list: () => api.get('/api/schools'),
  listDeleted: () => api.get('/api/schools/deleted'),
  create: (body: unknown) => api.post('/api/schools', body),
  importBulk: (schools: unknown[]) => api.post('/api/schools/import', { schools }),
  update: (id: string, body: unknown) => api.put(`/api/schools/${id}`, body),
  deactivate: (id: string) => api.put(`/api/schools/${id}/deactivate`, {}),
  activate: (id: string) => api.put(`/api/schools/${id}/activate`, {}),
  delete: (id: string) => api.delete(`/api/schools/${id}`),
  restore: (id: string) => api.put(`/api/schools/${id}/restore`, {}),
  gradeLevels: () => api.get('/api/schools/grade-levels'),
};

// BNCC (super_admin)
export const bnccApi = {
  list: (params?: Record<string, string>) => api.get(`/api/bncc${toQuery(params)}`),
  meta: () => api.get('/api/bncc/meta'),
  create: (body: unknown) => api.post('/api/bncc', body),
  bulk: (skills: unknown[]) => api.post('/api/bncc/bulk', { skills }),
  update: (id: string, body: unknown) => api.put(`/api/bncc/${id}`, body),
  delete: (id: string) => api.delete(`/api/bncc/${id}`),
};

// Disciplinas (super_admin + admin)
export const subjectsApi = {
  list: (params?: Record<string, string>) => api.get(`/api/subjects${toQuery(params)}`),
  listAll: () => api.get('/api/subjects?include_inactive=true'),
  create: (body: unknown) => api.post('/api/subjects', body),
  update: (id: string, body: unknown) => api.put(`/api/subjects/${id}`, body),
  reactivate: (id: string) => api.put(`/api/subjects/${id}`, { active: true }),
  delete: (id: string) => api.delete(`/api/subjects/${id}`),
};

// Impersonação (super_admin)
export const impersonateApi = {
  start: (userId: string) => api.post(`/api/usuarios/${userId}/impersonate`, {}),
};

// "Gerar nova senha" (secretaria / Admin geral)
export const resetPasswordApi = {
  reset: (userId: string) => api.post(`/api/usuarios/${userId}/reset-password`, {}),
};

// Livros
export const booksApi = {
  list: () => api.get('/api/books'),
  collections: () => api.get('/api/books/collections'),
  myCollections: () => api.get('/api/books/my-collections'),
  createCollection: (body: unknown) => api.post('/api/books/collections', body),
  updateCollection: (id: string, body: unknown) => api.put(`/api/books/collections/${id}`, body),
  /** Edita nome, unidades e anos de um PDF (o arquivo continua o mesmo). */
  updateItem: (id: string, body: unknown) => api.put(`/api/books/${id}`, body),
  subjectSuggestions: () => api.get<string[]>('/api/books/subjects/suggestions'),
  deleteCollection: (id: string) => api.delete(`/api/books/collections/${id}`),
  delete: (id: string) => api.delete(`/api/books/${id}`),
  fileUrl: (id: string) => `${BASE}/api/books/${id}/file`,
  // URL com token na query — usar SOMENTE para "abrir em nova aba" / link direto
  fileUrlWithToken: (id: string) => {
    const t = getToken();
    return t ? `${BASE}/api/books/${id}/file?token=${encodeURIComponent(t)}` : `${BASE}/api/books/${id}/file`;
  },
  create: async (form: FormData) => {
    const token = getToken();
    const headers: Record<string, string> = {};
    if (token) headers['Authorization'] = `Bearer ${token}`;
    const res = await fetch(`${BASE}/api/books`, { method: 'POST', body: form, headers });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ message: httpMessage(res.status) }));
      throw new Error(err.message || `HTTP ${res.status}`);
    }
    return res.json();
  },
  addItem: async (collectionId: string, form: FormData) => {
    const token = getToken();
    const headers: Record<string, string> = {};
    if (token) headers['Authorization'] = `Bearer ${token}`;
    const res = await fetch(`${BASE}/api/books/collections/${collectionId}/items`, { method: 'POST', body: form, headers });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ message: httpMessage(res.status) }));
      throw new Error(err.message || `HTTP ${res.status}`);
    }
    return res.json();
  },
};

// ── Utility ───────────────────────────────────────────────────
// Provas em PDF
export const provasApi = {
  list: (params?: Record<string, string>) =>
    api.get(`/api/provas${toQuery(params)}`),
  delete: (id: string) =>
    api.delete(`/api/provas/${id}`),
  downloadUrlWithToken: (id: string) => {
    const t = getToken();
    return t ? `${BASE}/api/provas/${id}/download?token=${encodeURIComponent(t)}` : `${BASE}/api/provas/${id}/download`;
  },
  create: async (form: FormData) => {
    const token = getToken();
    const headers: Record<string, string> = {};
    if (token) headers['Authorization'] = `Bearer ${token}`;
    const res = await fetch(`${BASE}/api/provas`, { method: 'POST', body: form, headers });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ message: httpMessage(res.status) }));
      throw new Error(err.message || `HTTP ${res.status}`);
    }
    return res.json();
  },
};

// PEI — Plano Educacional Individualizado (direção, pedagógico e professor)
export const peiApi = {
  list: () => api.get<PeiList>('/api/pei'),
  get: (studentId: string) => api.get<PeiDetail>(`/api/pei/${studentId}`),
  save: (studentId: string, body: unknown) => api.put<PeiDetail>(`/api/pei/${studentId}`, body),
  followup: (studentId: string, body: unknown) => api.post<PeiDetail>(`/api/pei/${studentId}/acompanhamentos`, body),
  delete: (studentId: string) => api.delete(`/api/pei/${studentId}`),
  bncc: (search: string) =>
    api.get<{ code: string; description: string }[]>(`/api/pei/bncc${toQuery({ search })}`),
};

/** Arquivos (envio e download) fora do apiFetch: o corpo não é JSON. */
async function fileFetch(path: string, options: RequestInit = {}): Promise<Response> {
  if (isDemoSession()) {
    notify(DEMO_READONLY_MESSAGE);
    throw new Error('DEMO_READONLY');
  }
  const token = getToken();
  const res = await fetch(`${BASE}${path}`, { ...options, headers: token ? { Authorization: `Bearer ${token}` } : {} })
    .catch(() => { throw new Error('Falha de conexão. Verifique a internet e tente de novo.'); });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ message: httpMessage(res.status) }));
    if (res.status === 403 && err.code === 'SCHOOL_INACTIVE') endInactiveSession('unidade-inativa');
    if (res.status === 403 && err.code === 'ACCOUNT_INACTIVE') endInactiveSession('conta-inativa');
    if (res.status === 401 && err.code === 'TOKEN_INVALID' && !renewingToken && token === getToken()) endInactiveSession('sessao-expirada');
    throw new Error(err.message || `HTTP ${res.status}`);
  }
  return res;
}
const fileForm = (file: File) => { const f = new FormData(); f.append('file', file); return f; };

// Biblioteca de Materiais Adaptados (ver e baixar: equipe; o resto: super admin)
const MAT = '/api/materiais-adaptados';
export const materiaisAdaptadosApi = {
  list: (collection: string, manage: boolean) =>
    api.get<AdaptedCatalog>(`${MAT}${toQuery({ collection, manage: manage ? '1' : '' })}`),
  download: async (id: string, filename: string) => {
    const blob = await (await fileFetch(`${MAT}/${id}/arquivo`)).blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = filename;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  },
  cover: async (id: string, version: string) =>
    (await fileFetch(`${MAT}/colecoes/${id}/capa?v=${encodeURIComponent(version)}`)).blob(),
  createCollection: (name: string) => api.post<AdaptedCollection>(`${MAT}/colecoes`, { name }),
  patchCollection: (id: string, body: { name?: string; active?: boolean }) => api.patch(`${MAT}/colecoes/${id}`, body),
  putCover: (id: string, file: File) => fileFetch(`${MAT}/colecoes/${id}/capa`, { method: 'PUT', body: fileForm(file) }),
  deleteCover: (id: string) => api.delete(`${MAT}/colecoes/${id}/capa`),
  access: (id: string) => api.get<AdaptedSchool[]>(`${MAT}/colecoes/${id}/acessos`),
  saveAccess: (id: string, school_ids: string[]) => api.put(`${MAT}/colecoes/${id}/acessos`, { school_ids }),
  patchBook: (id: string, body: { title?: string; grade?: string; subject?: string; active?: boolean }) => api.patch(`${MAT}/livros/${id}`, body),
  patchLesson: (id: string, body: { name?: string; active?: boolean }) => api.patch(`${MAT}/licoes/${id}`, body),
  upload: async (form: FormData) =>
    (await fileFetch(MAT, { method: 'POST', body: form })).json() as Promise<{ id: string; inactive: AdaptedInactive }>,
  patchProfile: (id: string, profile: string) => api.patch(`${MAT}/${id}`, { profile }),
  replaceFile: (id: string, file: File) => fileFetch(`${MAT}/${id}/arquivo`, { method: 'PUT', body: fileForm(file) }),
  remove: (id: string) => api.delete(`${MAT}/${id}`),
};

function toQuery(params?: Record<string, string>): string {
  if (!params || !Object.keys(params).length) return '';
  const qs = new URLSearchParams(
    Object.fromEntries(Object.entries(params).filter(([, v]) => v != null && v !== ''))
  ).toString();
  return qs ? `?${qs}` : '';
}

// Construtor de provas (professor, coordenação e direção)
const CP = '/api/construtor-provas';
export const construtorProvasApi = {
  list: () => api.get<ExamListRow[]>(CP),
  options: (escola?: string) => api.get<ExamOptions>(`${CP}/opcoes${toQuery({ escola: escola ?? '' })}`),
  get: (id: string) => api.get<ExamDetail>(`${CP}/${id}`),
  create: (body: ExamHeader) => api.post<{ id: string }>(CP, body),
  save: (id: string, body: ExamHeader & { version: number; questions: ExamQuestion[]; roteiro?: string[] }) =>
    api.put<{ version: number; updated_at: string }>(`${CP}/${id}`, body),
  duplicate: (id: string) => api.post<{ id: string }>(`${CP}/${id}/duplicar`, {}),
  remove: (id: string) => api.delete(`${CP}/${id}`),
  generate: (body: GenRequest) => api.post<GenResult>(`${CP}/gerar`, body),
  /** Lê a prova (fotos ou um PDF) com a IA; nada é guardado. */
  importFiles: async (id: string, files: Blob[], names: string[]) => {
    const form = new FormData();
    files.forEach((f, i) => form.append('arquivos', f, names[i]));
    return (await fileFetch(`${CP}/${id}/importar`, { method: 'POST', body: form })).json() as Promise<ImportResult>;
  },
  /** Prova para imprimir (a adaptada só sai depois de revisada). */
  printable: (id: string) => api.get<ExamDetail>(`${CP}/${id}/impressao`),
  adaptations: (id: string) => api.get<{ students: AdaptStudent[] }>(`${CP}/${id}/adaptacoes`),
  adapt: (id: string, student_id: string) => api.post<{ id: string; replaced: boolean }>(`${CP}/${id}/adaptar`, { student_id }),
  review: (id: string, version: number) => api.post<{ reviewed_at: string }>(`${CP}/${id}/revisao`, { version, declaration: true }),
  // Aprovação da coordenação
  config: () => api.get<{ approval_required: boolean; can_edit: boolean }>(`${CP}/config`),
  setConfig: (approval_required: boolean) => api.put<{ approval_required: boolean }>(`${CP}/config`, { approval_required }),
  submit: (id: string, version: number, comment?: string) => api.post(`${CP}/${id}/enviar`, { version, comment }),
  cancelSubmit: (id: string) => api.post(`${CP}/${id}/cancelar-envio`, {}),
  approve: (id: string, version: number) => api.post(`${CP}/${id}/aprovar`, { version }),
  sendBack: (id: string, comment: string) => api.post(`${CP}/${id}/devolver`, { comment }),
  reopen: (id: string) => api.post(`${CP}/${id}/reabrir`, {}),
  /** Pacote da turma (uma prova por aluno + gabaritos). */
  classPackage: (id: string) => api.get<ExamPackage>(`${CP}/${id}/pacote`),
};

// Banco de questões da unidade (construtor de provas)
const BQ = '/api/banco-questoes';
export const bancoQuestoesApi = {
  list: (f: BankFilters) => api.get<BankPage>(`${BQ}${toQuery(f as Record<string, string>)}`),
  save: (body: { subject_id: string; grade_level_id: string; question: ExamQuestion; source_exam_id?: string | null }) =>
    api.post<{ id: string; updated: boolean }>(BQ, body),
  update: (id: string, body: { subject_id: string; grade_level_id: string; question: ExamQuestion }) => api.put(`${BQ}/${id}`, body),
  remove: (id: string) => api.delete(`${BQ}/${id}`),
  used: (ids: string[]) => api.post(`${BQ}/usos`, { ids }),
};
