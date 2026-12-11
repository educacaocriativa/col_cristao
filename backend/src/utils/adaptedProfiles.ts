// Tipos de adaptação e séries da Biblioteca de Materiais Adaptados (mesmos ids
// do SuperPro). Os rótulos ficam em frontend/app/_lib/materiaisAdaptados.ts.

// Mesmas opções de "Outros" do PEI (frontend/app/_lib/pei.ts, OTHER_CONDITIONS);
// "Baixa visão" já é um tipo próprio e fica de fora.
const OTHER_CONDITIONS = [
  'Transtorno do Desenvolvimento Intelectual (deficiência intelectual)',
  'Transtorno do Desenvolvimento da Linguagem (TDL)',
  'Transtorno do Desenvolvimento da Coordenação (TDC)',
  'Discalculia — dificuldades específicas de aprendizagem da matemática',
  'Disgrafia — dificuldades relacionadas à escrita, especialmente ao seu aspecto gráfico',
  'Transtorno específico da aprendizagem com prejuízo na leitura-escrita',
  'Transtorno específico da aprendizagem com prejuízo na matemática',
  'Deficiência intelectual leve',
  'Atraso global do desenvolvimento',
  'Funcionamento intelectual limítrofe',
  'Transtorno obsessivo-compulsivo (TOC)',
  'Transtorno de ansiedade generalizada',
  'Paralisia cerebral',
  'Hidrocefalia',
  'Meningite com sequelas neurológicas',
  'Distrofias musculares',
  'Síndrome de Down',
  'Deficiência auditiva',
  'Atrofia cerebral',
];

function otherProfileId(label: string): string {
  const slug = label.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  return `other:${slug}`;
}

export const ADAPTED_PROFILE_IDS: readonly string[] = [
  'tea1', 'tea2', 'tea3', 'tdah', 'baixa_visao', 'dislexia', 'personalizado', 'giftedness', 'typical',
  ...OTHER_CONDITIONS.map(otherProfileId),
];

export const ADAPTED_GRADES: readonly string[] = [
  'Infantil II', 'Infantil III', 'Infantil IV', 'Infantil V',
  '1º ano', '2º ano', '3º ano', '4º ano', '5º ano', '6º ano', '7º ano', '8º ano', '9º ano',
  '1ª série EM', '2ª série EM', '3ª série EM',
];
