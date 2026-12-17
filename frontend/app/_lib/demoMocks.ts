// ──────────────────────────────────────────────────────────────
// Mock API responses for demo sessions.
// Intercepted in api.ts when `isDemoSession()` is true.
// Reuses existing demo data from dashboard/_components/*.
// ──────────────────────────────────────────────────────────────

import type { PeiDetail } from "./pei";
import type { AdaptedCatalog } from "./materiaisAdaptados";
import {
  MOCK_SUBJECTS,
  MOCK_ACTIVITIES,
  MOCK_ANNOUNCEMENTS,
  MOCK_EVENTS,
} from "../dashboard/_components/mockData";
import {
  TEACHER_CLASSES,
  CLASS_GRADES,
  CLASS_STUDENTS,
  DIARY_ENTRIES,
} from "../dashboard/_components/teacherMockData";

// ── Escolas (super_admin) ────────────────────────────────────
const DEMO_SCHOOLS = [
  {
    id: "demo-school",
    name: "Unidade Centro",
    city: "Maringá",
    state: "PR",
    address: "Av. Colombo, 1234",
    zip_code: "87000-000",
    manager_name: "Roberto Alves",
    manager_email: "diretor@colegiocristao.edu.br",
    manager_whatsapp: "41999990000",
    active: true,
    created_at: "2025-02-10T10:00:00Z",
    student_count: 420,
    teacher_count: 28,
    admin_count: 1,
    admin_id: "demo-admin-id",
    admin_name: "Maria Santos",
    admin_email: "admin@colegiocristao.edu.br",
    admin_profile_code: "ADM25001",
    admin_cpf: "111.111.111-11",
  },
  {
    id: "demo-school-2",
    name: "Unidade Norte",
    city: "Sarandi",
    state: "PR",
    address: "Rua das Palmeiras, 500",
    zip_code: "87100-000",
    manager_name: "Patrícia Lima",
    manager_email: "patricia@colegiocristao.edu.br",
    manager_whatsapp: "41988880000",
    active: true,
    created_at: "2025-03-01T10:00:00Z",
    student_count: 310,
    teacher_count: 21,
    admin_count: 1,
    admin_id: "demo-admin-id-2",
    admin_name: "André Souza",
    admin_email: "andre@colegiocristao.edu.br",
    admin_profile_code: "ADM25002",
    admin_cpf: "222.222.222-22",
  },
  {
    id: "demo-school-3",
    name: "Unidade Oeste",
    city: "Paiçandu",
    state: "PR",
    address: "Rua Brasil, 88",
    zip_code: "87140-000",
    manager_name: "Fernanda Rocha",
    manager_email: "fernanda@colegiocristao.edu.br",
    manager_whatsapp: "41977770000",
    active: true,
    created_at: "2025-03-15T10:00:00Z",
    student_count: 275,
    teacher_count: 18,
    admin_count: 1,
    admin_id: "demo-admin-id-3",
    admin_name: "Júlio César",
    admin_email: "julio@colegiocristao.edu.br",
    admin_profile_code: "ADM25003",
    admin_cpf: "333.333.333-33",
  },
];

// ── Grade levels ─────────────────────────────────────────────
const DEMO_GRADE_LEVELS = [
  { id: "gl1", name: "1º Ano",    order_index: 1,  segment: "Fundamental I" },
  { id: "gl2", name: "2º Ano",    order_index: 2,  segment: "Fundamental I" },
  { id: "gl3", name: "3º Ano",    order_index: 3,  segment: "Fundamental I" },
  { id: "gl4", name: "4º Ano",    order_index: 4,  segment: "Fundamental I" },
  { id: "gl5", name: "5º Ano",    order_index: 5,  segment: "Fundamental I" },
  { id: "gl6", name: "6º Ano",    order_index: 6,  segment: "Fundamental II" },
  { id: "gl7", name: "7º Ano",    order_index: 7,  segment: "Fundamental II" },
  { id: "gl8", name: "8º Ano",    order_index: 8,  segment: "Fundamental II" },
  { id: "gl9", name: "9º Ano",    order_index: 9,  segment: "Fundamental II" },
];

// ── Turmas (reutiliza TEACHER_CLASSES) ───────────────────────
const DEMO_TURMAS = TEACHER_CLASSES.map((t) => ({
  id:             t.id,
  name:           t.className,
  grade_level_id: "gl4",
  grade_name:     t.gradeName,
  full_name:      t.name,
  shift:          "manha",
  segment:        "fundamental_i",
  year:           t.gradeName,
  student_count:  t.studentCount,
  subject_count:  1,
  // Mesmo formato do servidor (GET /api/turmas e /api/turmas/:id) — Diário, Chamada e Notas usam
  subjects: [{
    id:         `${t.id}-${t.subjectId}`,
    subject_id: t.subjectId,
    name:       t.subjectName,
    color:      t.subjectColor,
    icon:       t.subjectIcon,
  }],
}));

// ── Agenda da semana do professor (mesmo formato do GET /api/schedule/week) ──
const DEMO_WEEK_SLOTS = TEACHER_CLASSES.flatMap((t, i) =>
  [1, 2, 3, 4, 5]
    .filter((day) => (day + i) % 2 === 0 || day === 5)
    .map((day) => ({
      day_of_week:   day,
      period:        i + 1,
      subject_id:    t.subjectId,
      subject_name:  t.subjectName,
      subject_color: t.subjectColor,
      subject_icon:  t.subjectIcon,
      class_id:      t.id,
      class_name:    t.name,
    }))
);

// ── Boletim do filho/aluno (mesmo formato do GET /api/alunos/:id/notas) ──
const DEMO_STUDENT_GRADES = [
  { subject_id: "s1", subject_name: "Matemática", subject_color: "#3b82f6", scores: [72, 78] },
  { subject_id: "s2", subject_name: "Português",  subject_color: "#8b5cf6", scores: [85, 88] },
  { subject_id: "s3", subject_name: "Ciências",   subject_color: "#10b981", scores: [90, 86] },
  { subject_id: "s4", subject_name: "História",   subject_color: "#f59e0b", scores: [64, 70] },
].flatMap((s) => s.scores.map((score, i) => ({
  bimester:      i + 1,
  score,
  final_score:   score,
  subject_id:    s.subject_id,
  subject_name:  s.subject_name,
  subject_color: s.subject_color,
})));

// ── Alunos (flatten CLASS_STUDENTS) ──────────────────────────
const DEMO_ALUNOS = Object.entries(CLASS_STUDENTS).flatMap(([classId, students]) =>
  students.map((s) => {
    const turma = DEMO_TURMAS.find((t) => t.id === classId);
    return {
      id: s.id,
      name: s.name,
      email: `${s.name.toLowerCase().replace(/\s+/g, ".").normalize("NFD").replace(/[\u0300-\u036f]/g, "")}@aluno.colegiocristao.edu.br`,
      cpf: `000.000.000-${s.id.slice(-2).padStart(2, "0")}`,
      enrollment: s.enrollment,
      internal_enrollment: s.enrollment,
      sere_enrollment: "",
      classes: turma?.full_name ?? "",
      class_id: classId,
      class_ids: [classId],
      active: true,
      profile_code: `ALU25${s.enrollment.slice(-3)}`,
    };
  })
);

// ── Professores (mock fixo) ──────────────────────────────────
const DEMO_PROFESSORES = [
  { id: "t1", name: "Roberto Silva",  email: "roberto@colegiocristao.edu.br",  cpf: "123.456.789-00", whatsapp: "41999990001", role: "professor", profile_code: "PRO25001", active: true },
  { id: "t2", name: "Mariana Costa",  email: "mariana@colegiocristao.edu.br",  cpf: "234.567.890-11", whatsapp: "41999990002", role: "professor", profile_code: "PRO25002", active: true },
  { id: "t3", name: "André Lima",     email: "andre.lima@colegiocristao.edu.br", cpf: "345.678.901-22", whatsapp: "41999990003", role: "professor", profile_code: "PRO25003", active: true },
  { id: "t4", name: "Carla Mendes",   email: "carla@colegiocristao.edu.br",    cpf: "456.789.012-33", whatsapp: "41999990004", role: "professor", profile_code: "PRO25004", active: true },
  { id: "t5", name: "Lucas Ferreira", email: "lucas@colegiocristao.edu.br",    cpf: "567.890.123-44", whatsapp: "41999990005", role: "professor", profile_code: "PRO25005", active: false },
];

// ── Pedagógicos ──────────────────────────────────────────────
const DEMO_PEDAGOGICOS = [
  { id: "p1", name: "Ana Paula Oliveira", email: "ana.paula@colegiocristao.edu.br", cpf: "987.654.321-00", whatsapp: "41999990010", role: "pedagogico", profile_code: "PED25001", active: true },
  { id: "p2", name: "Ricardo Barros",     email: "ricardo@colegiocristao.edu.br",   cpf: "876.543.210-11", whatsapp: "41999990011", role: "pedagogico", profile_code: "PED25002", active: true },
];

// ── BNCC ─────────────────────────────────────────────────────
const DEMO_BNCC = [
  { id: "b1", code: "EF04MA08", description: "Frações como parte de um todo",       discipline: "Matemática", segment: "Fundamental I", year: 4, coverage: 85 },
  { id: "b2", code: "EF04LP01", description: "Interpretação de textos narrativos",  discipline: "Português",  segment: "Fundamental I", year: 4, coverage: 72 },
  { id: "b3", code: "EF04CI01", description: "Fenômenos naturais e sua explicação", discipline: "Ciências",   segment: "Fundamental I", year: 4, coverage: 63 },
  { id: "b4", code: "EF04HI04", description: "Brasil Colonial e suas dinâmicas",    discipline: "História",   segment: "Fundamental I", year: 4, coverage: 90 },
  { id: "b5", code: "EF04GE02", description: "Elementos naturais e transformados",  discipline: "Geografia",  segment: "Fundamental I", year: 4, coverage: 78 },
];

// ── Construtor de provas ─────────────────────────────────────
const DEMO_EXAM_QUESTIONS = [
  { id: "dq1", kind: "multiple_choice", prompt: "Qual é o resultado de 7 × 8?", support_text: "", value: 2,
    alternatives: [{ text: "54", correct: false }, { text: "56", correct: true }, { text: "58", correct: false }, { text: "64", correct: false }],
    true_false_items: [], sub_questions: [], complete_text: "", hidden_words: [], expected_answer: "", response_lines: 3, response_lines_blank: false,
    justification: "7 × 8 = 56: sete grupos de oito.", skill_references: ["EF04MA06"] },
  { id: "dq2", kind: "true_false", prompt: "Julgue as afirmações sobre frações.", support_text: "", value: 2,
    alternatives: [], true_false_items: [{ text: "1/2 é maior que 1/4.", value: "V" }, { text: "2/4 é diferente de 1/2.", value: "F" }],
    sub_questions: [], complete_text: "", hidden_words: [], expected_answer: "", response_lines: 3, response_lines_blank: false, justification: "", skill_references: [] },
  { id: "dq3", kind: "complete", prompt: "Complete a frase.", support_text: "", value: 1, alternatives: [], true_false_items: [], sub_questions: [],
    complete_text: "Em uma fração, o número de cima é o numerador e o de baixo é o denominador.", hidden_words: ["numerador", "denominador"],
    expected_answer: "", response_lines: 3, response_lines_blank: false, justification: "", skill_references: [] },
  { id: "dq4", kind: "discursive", prompt: "Explique, com suas palavras, como você resolveria 125 + 78.", support_text: "", value: 3,
    alternatives: [], true_false_items: [], sub_questions: [], complete_text: "", hidden_words: [],
    expected_answer: "Somar unidades, dezenas e centenas, com reagrupamento: 203.", response_lines: 5, response_lines_blank: false, justification: "", skill_references: [] },
  { id: "dq5", kind: "multiple_questions", prompt: "Observe a tabela de preços da cantina e responda.", support_text: "Suco: R$ 4,00 · Pão de queijo: R$ 3,50 · Fruta: R$ 2,00", value: 2,
    alternatives: [], true_false_items: [], sub_questions: [{ text: "Quanto custam um suco e uma fruta?", answer: "R$ 6,00" }, { text: "Qual o item mais barato?", answer: "A fruta" }],
    complete_text: "", hidden_words: [], expected_answer: "", response_lines: 3, response_lines_blank: false, justification: "", skill_references: [] },
];
const DEMO_EXAM = {
  id: "demo-prova-1", school_id: "sch1", title: "Avaliação de Matemática — 4º bimestre", subject_id: "s1", grade_level_id: "gl4",
  class_id: null, exam_date: "2026-12-15", instructions: "Leia cada questão com atenção.\nUse caneta azul ou preta.",
  questions: DEMO_EXAM_QUESTIONS, version: 1, creator_id: null, created_at: "2026-12-01T12:00:00Z", updated_at: "2026-12-10T12:00:00Z",
  subject_name: "Matemática", grade_name: "4º Ano", max_alternatives: 4, class_name: null, school_name: "Unidade Centro",
  creator_name: "Professor(a) demo", updated_by_name: "Professor(a) demo", can_delete: true,
  base_exam_id: null, adapted_for_student_id: null, adaptation: null, reviewed_version: null, reviewed_at: null, reviewed_by_name: null,
  is_adapted: false, review_ok: false, student_name: null, base_title: null,
  status: "draft", approved_version: null, status_at: null, status_comment: null, status_by_name: null, approved_ok: false,
  approval_required: false, base_status: null, base_approved_ok: null, can_approve: false, can_flow: false, can_manage: false, print_block: null, approval_block: null, events: [],
};

// ── Subjects ─────────────────────────────────────────────────
const DEMO_SUBJECTS = MOCK_SUBJECTS.map((s, i) => ({
  id: `s${i + 1}`,
  name: s.name,
  icon: s.icon,
  color: s.color,
  active: true,
}));

// ── Coins / Gamification ─────────────────────────────────────
const DEMO_COINS_BALANCE = { balance: 750, total_earned: 1250, total_spent: 500 };
const DEMO_COINS_RANKING = CLASS_STUDENTS["t1"]?.slice(0, 10).map((s, i) => ({
  user_id: s.id,
  name: s.name,
  school_name: "Unidade Centro",
  coins: 900 - i * 60,
  position: i + 1,
})) ?? [];

// ── Loja ─────────────────────────────────────────────────────
const DEMO_LOJA = [
  { id: "l1", name: "Camiseta Cosmonauta",  description: "Camiseta oficial da plataforma",           price: 400, stock: 15, image_url: null, active: true },
  { id: "l2", name: "Ingresso Cinema",      description: "Ingresso para sessão no cinema da cidade", price: 800, stock: 6,  image_url: null, active: true },
  { id: "l3", name: "Livro ilustrado",      description: "Livro infantil de aventura",                price: 300, stock: 20, image_url: null, active: true },
];

// ── Social feed ──────────────────────────────────────────────
const DEMO_SOCIAL_POSTS = [
  {
    id: "sp1",
    content: "Parabéns à turma Cativante pela conquista no desafio de matemática! 🎉",
    status: "approved",
    likes_count: 14,
    created_at: "2025-04-10T14:30:00Z",
    author_id: "t1",
    author_name: "Roberto Silva",
    author_role: "professor",
    comments: [
      { id: "c1", content: "Arrasaram!!", author_name: "Alice Fernandes", created_at: "2025-04-10T15:00:00Z" },
    ],
  },
  {
    id: "sp2",
    content: "Hoje começamos o projeto de leitura compartilhada. Muito empolgante ver a turma engajada!",
    status: "approved",
    likes_count: 9,
    created_at: "2025-04-09T10:20:00Z",
    author_id: "t2",
    author_name: "Mariana Costa",
    author_role: "professor",
    comments: [],
  },
  {
    id: "sp3",
    content: "Feira de ciências confirmada para 20/04. Todas as turmas participarão!",
    status: "approved",
    likes_count: 22,
    created_at: "2025-04-08T08:00:00Z",
    author_id: "demo-admin-id",
    author_name: "Maria Santos",
    author_role: "admin",
    comments: [],
  },
];

// ── Comunicados ──────────────────────────────────────────────
const DEMO_COMUNICADOS = MOCK_ANNOUNCEMENTS.map((a, i) => ({
  id: `com${i + 1}`,
  title: a.title,
  content: a.content,
  priority: a.priority,
  published_at: a.date + "T12:00:00",
  expires_on: null,
  expired: false,
  class_id: null,
  class_name: null,
  creator_id: "demo-admin-id",
  creator_name: a.author,
  creator_role: a.role === "Admin" ? "admin" : a.role,
  can_delete: false,
  read: a.read,
}));

// ── Diário ───────────────────────────────────────────────────
const DEMO_DIARIO = DIARY_ENTRIES.map((d) => ({
  id:          d.id,
  class_id:    d.classId,
  date:        d.date,
  title:       d.content.slice(0, 60),
  content:     d.content,
  objectives:  d.objectives ?? "",
  methodology: d.methodology ?? "",
  resources:   d.resources ?? "",
  author_name: "Roberto Silva",
}));

// ── Calendário ───────────────────────────────────────────────
const DEMO_CALENDAR = MOCK_EVENTS.map((e) => ({
  id:           e.id,
  title:        e.title,
  description:  null,
  event_type:   e.type,
  date:         e.date,
  end_date:     e.date,
  color:        e.color,
  all_day:      true,
  class_id:     null,
  class_name:   null,
  creator_name: "Direção",
  can_delete:   false,
}));

// ── Atividades ───────────────────────────────────────────────
const DEMO_ATIVIDADES = MOCK_ACTIVITIES.map((a) => ({
  id:         a.id,
  title:      a.title,
  subject:    a.subject,
  due_date:   a.dueDate,
  due_time:   a.dueTime ?? null,
  status:     a.status,
  type:       a.type,
  color:      a.subjectColor,
  class_id:   "t1",
  max_score:  a.maxScore,
  bimester:   a.bimester,
}));

const DEMO_PROVAS = [
  {
    id: "prova-demo-1",
    name: "Prova Diagnostica - Matematica",
    original_filename: "prova-diagnostica-matematica.pdf",
    file_size: 1843200,
    mime_type: "application/pdf",
    created_at: "2026-02-15T10:00:00Z",
    created_by_name: "Sistema Admin",
  },
  {
    id: "prova-demo-2",
    name: "Simulado 1 - Lingua Portuguesa",
    original_filename: "simulado-portugues.pdf",
    file_size: 2310144,
    mime_type: "application/pdf",
    created_at: "2026-03-02T10:00:00Z",
    created_by_name: "Sistema Admin",
  },
];

// ── Matcher de endpoints ─────────────────────────────────────
// Retorna o mock apropriado para o path, ou array/objeto vazio
// para endpoints não mapeados (evita quebrar a UI).
// ── PEI ──────────────────────────────────────────────────────
// Dois alunos com PEI (um vigente, um em elaboração); o resto aparece em "Sem PEI".
const DEMO_PEI_DETAILS: Record<string, PeiDetail> = {};
function demoPeiFor(idx: number): PeiDetail | null {
  const a = DEMO_ALUNOS[idx];
  if (!a) return null;
  const vigente = idx === 0;
  return {
    student: { id: a.id, name: a.name, school_name: "Unidade Centro", classes: a.classes, internal_enrollment: a.internal_enrollment },
    pei: {
      condition: vigente ? "tea1" : "adhd",
      extra_conditions: vigente ? ["adhd"] : [],
      condition_other: null,
      vigencia_inicio: vigente ? `${new Date().getFullYear()}-02-10` : null,
      proxima_revisao: vigente ? `${new Date().getFullYear() + 1}-04-30` : null,
      status: vigente ? "vigente" : "elaboracao",
      created_at: "2026-02-10T12:00:00Z",
      updated_at: "2026-03-02T12:00:00Z",
      updated_by_name: "Ana Paula Oliveira",
      content: vigente ? {
        revisao_periodo: "bimestre",
        historico: "Acompanhamento com fonoaudióloga desde os 5 anos. Frequenta a sala de recursos duas vezes por semana.",
        avaliacao_areas: [
          { chave: "cognitiva", nivel: "apoio_pontual", descricao: "Lê frases curtas; perde o foco em textos longos." },
          { chave: "comunicacao", nivel: "apoio_pontual", descricao: "Comunica-se bem com adultos; evita falar em grupo." },
          { chave: "socioemocional", nivel: "apoio_continuo", descricao: "Desorganiza-se com mudanças de rotina sem aviso." },
          { chave: "motora", nivel: "autonomia", descricao: "" },
        ],
        potencias: ["Memória visual muito boa", "Interesse por astronomia"],
        barreiras: ["Ruído alto dispersa", "Transições sem aviso prévio"],
        objetivos: [
          { texto: "Ler e compreender textos curtos com apoio de imagens", bncc: ["EF04LP01"], prazo: "curto", nivel_apoio: "pontual", situacao: "alcancado" },
          { texto: "Resolver problemas de adição com material concreto", bncc: ["EF04MA03"], prazo: "medio", nivel_apoio: "continuo", situacao: "em_progresso" },
          { texto: "Participar de atividades em dupla por 15 minutos", bncc: [], prazo: "medio", nivel_apoio: "pontual", situacao: "nao_iniciado" },
        ],
        adaptacoes_acesso: ["enunciado_literal", "tempo_ampliado", "menos_estimulos"],
        adaptacoes_significativas: [],
        criterios_avaliacao: "Por evidência de progresso frente aos objetivos do PEI.",
        recursos_assistivos: "Quadro de rotina visual, timer, fones abafadores.",
        estrategias_sala: "Antecipar mudanças e dividir a tarefa em etapas visíveis.",
        orientacoes_familia: "Manter a rotina visual em casa e reforçar a leitura diária.",
        equipe: [
          { nome: "Mariana Costa", funcao: "Professora regente", assinado: true, assinado_em: "2026-02-12" },
          { nome: "Ana Paula Oliveira", funcao: "Coordenação pedagógica", assinado: true, assinado_em: "2026-02-12" },
          { nome: "Responsável", funcao: "Família", assinado: false },
        ],
        ciclos: [
          { rotulo: "1º bimestre", descricao: "Avançou na leitura com apoio de imagens.", status: "concluido", obj_alcancados: 1, obj_total: 3, data: "2026-04-28T12:00:00Z", encaminhamento: "manter" },
        ],
      } : { revisao_periodo: "bimestre", objetivos: [] },
    },
  };
}
[0, 1].forEach((i) => { const d = demoPeiFor(i); if (d) DEMO_PEI_DETAILS[d.student.id] = d; });

function demoPeiList() {
  const peis = Object.values(DEMO_PEI_DETAILS).map((d) => {
    const pei = d.pei!;
    const objs = pei.content.objetivos ?? [];
    return {
      id: d.student.id, name: d.student.name, school_name: d.student.school_name, classes: d.student.classes,
      condition: pei.condition, extra_conditions: pei.extra_conditions, proxima_revisao: pei.proxima_revisao,
      revisao_periodo: pei.content.revisao_periodo ?? null, objetivos_total: objs.length,
      objetivos_alcancados: objs.filter((o) => o.situacao === "alcancado").length,
      status: pei.status, updated_at: pei.updated_at,
    };
  });
  const sem_pei = DEMO_ALUNOS.filter((a) => !DEMO_PEI_DETAILS[a.id])
    .map((a) => ({ id: a.id, name: a.name, school_name: "Unidade Centro", classes: a.classes }));
  return { peis, sem_pei };
}

// ── Materiais adaptados ──────────────────────────────────────
const DEMO_ADAPTED: AdaptedCatalog = {
  items: [
    ["l1", "Lição 1 — A célula", "tea1"], ["l1", "Lição 1 — A célula", "tdah"], ["l1", "Lição 1 — A célula", "dislexia"],
    ["l2", "Lição 2 — Os seres vivos", "tdah"], ["l2", "Lição 2 — Os seres vivos", "baixa_visao"],
  ].map(([lesson_id, lesson, profile], i) => ({
    id: `demo-mat-${i}`, collection_id: "demo-colecao", book_id: "demo-livro", title: "Livro 1 — Ciências", grade: "6º ano", subject: "Ciências",
    book_active: true, lesson_id, lesson, lesson_active: true, profile, filename: `${lesson}.pdf`, size_bytes: 2_400_000 + i * 310_000,
  })),
  collections: [{ id: "demo-colecao", name: "Coleção Exploradores", active: true, cover: null, count: 5 }],
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function getDemoMockFor(path: string): any {
  const pathOnly = path.split("?")[0];

  // Auth
  if (pathOnly === "/api/auth/me") {
    return null; // quem chama usa getStoredUser() que já pega do localStorage
  }

  // Schools
  if (pathOnly === "/api/schools")          return DEMO_SCHOOLS;
  if (pathOnly === "/api/schools/deleted")  return [];
  if (pathOnly === "/api/schools/grade-levels") return DEMO_GRADE_LEVELS;

  // Turmas
  if (pathOnly === "/api/turmas")          return path.includes("inativas=1") ? [] : DEMO_TURMAS;
  if (/^\/api\/turmas\/[^/]+$/.test(pathOnly)) {
    const id = pathOnly.split("/")[3];
    const turma = DEMO_TURMAS.find((t) => t.id === id) ?? DEMO_TURMAS[0];
    // Mesmo formato do GET /api/turmas/:id real: inclui os alunos
    const students = (CLASS_STUDENTS[turma.id] ?? []).map((s) => ({
      id: s.id, name: s.name, email: s.email, internal_enrollment: s.enrollment, birth_date: null,
    }));
    return { ...turma, grade_level_name: turma.grade_name, academic_year: new Date().getFullYear(),
             students, studentCount: students.length };
  }
  if (/^\/api\/turmas\/[^/]+\/disciplinas$/.test(pathOnly)) return { subjects: [], teachers: [], available: [] };
  if (/^\/api\/turmas\/[^/]+\/alunos$/.test(pathOnly)) {
    const id = pathOnly.split("/")[3];
    return CLASS_STUDENTS[id] ?? [];
  }
  if (/^\/api\/turmas\/[^/]+\/chamada/.test(pathOnly)) return { alunos: [], registros: [] };
  if (/^\/api\/turmas\/[^/]+\/notas/.test(pathOnly))   return CLASS_GRADES[pathOnly.split("/")[3]] ?? [];
  if (/^\/api\/turmas\/[^/]+\/grade-items/.test(pathOnly)) return { items: [], scores: [], autoScores: [] };
  if (/^\/api\/turmas\/[^/]+\/activities-for-grading/.test(pathOnly)) return [];

  // Alunos
  if (pathOnly === "/api/alunos")          return DEMO_ALUNOS;
  if (pathOnly === "/api/alunos/filhos")   return [DEMO_ALUNOS[0]];
  if (/^\/api\/alunos\/[^/]+\/anos$/.test(pathOnly)) return [new Date().getFullYear()];
  if (/^\/api\/alunos\/[^/]+\/notas$/.test(pathOnly))      return DEMO_STUDENT_GRADES;
  if (/^\/api\/alunos\/[^/]+\/frequencia$/.test(pathOnly)) return [];
  if (/^\/api\/alunos\/[^/]+\/disciplinas$/.test(pathOnly)) return [];
  if (/^\/api\/alunos\/[^/]+\/atividades$/.test(pathOnly)) return DEMO_ATIVIDADES;

  // Usuários
  if (pathOnly === "/api/usuarios") {
    if (path.includes("removidos=1")) return [];
    return [...DEMO_PROFESSORES, ...DEMO_PEDAGOGICOS];
  }

  // Atividades
  if (pathOnly === "/api/atividades") return DEMO_ATIVIDADES;
  if (/^\/api\/atividades\/[^/]+$/.test(pathOnly)) {
    const id = pathOnly.split("/")[3];
    return DEMO_ATIVIDADES.find((a) => a.id === id) ?? DEMO_ATIVIDADES[0];
  }

  // Materiais
  if (pathOnly === "/api/materiais") return [];
  if (pathOnly === "/api/materiais/disciplinas") return [];
  if (pathOnly === "/api/trilhas/opcoes") return [];
  if (pathOnly === "/api/painel/professor") return { today: "", turmas: [], diario: [], expedicoes: [] };

  // Comunicados
  if (pathOnly === "/api/comunicados") return DEMO_COMUNICADOS;

  // Social
  if (pathOnly === "/api/social/posts") return DEMO_SOCIAL_POSTS;
  if (pathOnly === "/api/social/turmas") return { classes: [{ id: "demo-turma", full_name: "Turma Cativante" }], canModerate: false, readOnly: false };
  if (pathOnly === "/api/social/moderacao") return { posts: [], comments: [] };

  // Diário
  if (pathOnly === "/api/diario") return DEMO_DIARIO;

  // Calendário
  if (pathOnly === "/api/calendar") return DEMO_CALENDAR;

  // Schedule
  if (pathOnly === "/api/schedule/week") return DEMO_WEEK_SLOTS;
  if (pathOnly === "/api/schedule") return [];
  if (pathOnly === "/api/schedule/frequencia") return [];

  // Relatórios
  if (pathOnly === "/api/relatorios/desempenho") return {
    passing: 70, minAttendance: 75,
    resumo: { media: 78.4, alunos_avaliados: 4, alunos_abaixo: 1, alunos_total: 4, frequencia: 91.2 },
    byBimester: [{ bimester: 1, media: 76.1, alunos: 4 }, { bimester: 2, media: 80.7, alunos: 4 }],
    classAverages: [{ class_id: "c1", class_name: "4º Ano A", alunos: 4, media: 78.4, abaixo: 1, frequencia: 91.2 }],
    subjectAverages: [
      { subject_id: "s1", subject_name: "Matemática", color: "#3b82f6", media: 68.5, abaixo: 1 },
      { subject_id: "s2", subject_name: "Português", color: "#8b5cf6", media: 82.0, abaixo: 0 },
    ],
    atRiskStudents: [{ student_id: "u3", student_name: "Pedro Santos", class_name: "4º Ano A", media: 62.5, disciplinas_abaixo: 1, disciplinas: "Matemática" }],
    lowAttendance: [{ student_id: "u4", student_name: "Ana Lima", class_name: "4º Ano A", faltas: 6, aulas: 20, frequencia: 70 }],
  };
  if (pathOnly === "/api/relatorios/bncc") return DEMO_BNCC.map((b, i) => {
    const q = [4, 2, 0, 3, 1][i] ?? 0;
    return { id: b.id, code: b.code, description: b.description, subject_area: b.discipline, grade_level: "4º Ano",
      question_count: q, activity_count: q ? Math.ceil(q / 2) : 0, classes: q ? "4º Ano A" : "",
      coverage: q >= 3 ? "alta" : q >= 1 ? "media" : "baixa" };
  });
  if (pathOnly === "/api/relatorios/frequencia") return { absences: [] };

  // BNCC
  if (pathOnly === "/api/bncc")      return DEMO_BNCC;
  if (pathOnly === "/api/bncc/meta") return { total: DEMO_BNCC.length, disciplines: ["Matemática","Português","Ciências","História","Geografia"] };

  // Subjects
  if (pathOnly === "/api/subjects") return DEMO_SUBJECTS;

  // Coins
  if (pathOnly === "/api/coins")         return DEMO_COINS_BALANCE;
  if (pathOnly === "/api/coins/ranking") return DEMO_COINS_RANKING;

  // Loja
  if (pathOnly === "/api/loja")                  return DEMO_LOJA;
  if (pathOnly === "/api/loja/compras")          return [];
  if (pathOnly === "/api/loja/admin/compras")    return [];

  // Trilhas
  if (pathOnly === "/api/trilhas") return [];

  // Provas
  if (pathOnly === "/api/provas") return DEMO_PROVAS;

  // Materiais adaptados
  if (pathOnly === "/api/materiais-adaptados") return DEMO_ADAPTED;
  if (/^\/api\/materiais-adaptados\/colecoes\/[^/]+\/acessos$/.test(pathOnly)) {
    return DEMO_SCHOOLS.map((s, i) => ({ id: s.id, name: s.name, city: s.city, state: s.state, active: true, granted: i === 0 }));
  }

  // Construtor de provas
  if (pathOnly === "/api/construtor-provas") {
    return [{ id: DEMO_EXAM.id, title: DEMO_EXAM.title, exam_date: DEMO_EXAM.exam_date, updated_at: DEMO_EXAM.updated_at,
      subject_name: DEMO_EXAM.subject_name, grade_name: DEMO_EXAM.grade_name, class_name: null, creator_name: DEMO_EXAM.creator_name,
      school_name: DEMO_EXAM.school_name, question_count: DEMO_EXAM_QUESTIONS.length, total_value: 10, can_delete: true,
      base_exam_id: null, student_name: null, is_adapted: false, review_ok: false, adapted_count: 1, status: "draft", approved_ok: false }];
  }
  if (pathOnly === "/api/construtor-provas/opcoes") {
    return { subjects: DEMO_SUBJECTS.map((s) => ({ id: s.id, name: s.name })),
      grades: DEMO_GRADE_LEVELS.map((g) => ({ id: g.id, name: g.name, max_alternatives: 4 })),
      classes: DEMO_TURMAS.map((t) => ({ id: t.id, name: t.full_name, grade_level_id: t.grade_level_id })) };
  }
  if (pathOnly === "/api/construtor-provas/config") return { approval_required: false, can_edit: false };
  if (/^\/api\/construtor-provas\/[^/]+\/pacote$/.test(pathOnly)) {
    return { exam: DEMO_EXAM, adapted: [], students: [
      { id: "demo-aluno-1", name: "Aluno(a) demo 1", adapted_id: null, warning: null },
      { id: "demo-aluno-2", name: "Aluno(a) demo 2", adapted_id: null, warning: null },
    ] };
  }
  if (/^\/api\/construtor-provas\/[^/]+$/.test(pathOnly)) return DEMO_EXAM;
  if (/^\/api\/construtor-provas\/[^/]+\/impressao$/.test(pathOnly)) return DEMO_EXAM;
  if (/^\/api\/construtor-provas\/[^/]+\/adaptacoes$/.test(pathOnly)) {
    return { students: [
      { id: "demo-aluno-pei-1", name: "Aluno(a) demo com PEI", classes: "4º Ano A", adapted_id: null, review_ok: false, conditions: ["TDAH"], perfil: "TDAH", adaptations: 2 },
      { id: "demo-aluno-pei-2", name: "Outro(a) aluno(a) demo", classes: "4º Ano A", adapted_id: null, review_ok: false, conditions: ["Dislexia"], perfil: "Dislexia", adaptations: 1 },
    ] };
  }
  if (pathOnly === "/api/banco-questoes") {
    const items = DEMO_EXAM_QUESTIONS.slice(0, 3).map((q, i) => ({ id: `demo-banco-${i + 1}`, subject_id: "s1", subject_name: "Matemática", grade_level_id: "gl4", grade_name: "4º Ano",
      question: { ...q, bloom: "" }, usage_count: i, creator_name: "Professor(a) demo", school_name: "Unidade Centro", created_at: DEMO_EXAM.created_at,
      updated_at: DEMO_EXAM.updated_at, source_exam_id: null, can_edit: true, mine: i === 0 }));
    return { total: items.length, all: items.length, page_size: 30, items };
  }

  // PEI
  if (pathOnly === "/api/pei") return demoPeiList();
  if (pathOnly === "/api/pei/bncc") return DEMO_BNCC.map((b) => ({ code: b.code, description: b.description }));
  if (/^\/api\/pei\/[^/]+$/.test(pathOnly)) {
    const id = pathOnly.split("/")[3];
    if (DEMO_PEI_DETAILS[id]) return DEMO_PEI_DETAILS[id];
    const a = DEMO_ALUNOS.find((x) => x.id === id) ?? DEMO_ALUNOS[0];
    return { student: { id: a.id, name: a.name, school_name: "Unidade Centro", classes: a.classes, internal_enrollment: a.internal_enrollment }, pei: null };
  }

  // Fallback: array vazio para GETs desconhecidos
  return [];
}
