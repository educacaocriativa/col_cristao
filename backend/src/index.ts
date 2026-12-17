import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import dotenv from 'dotenv';
import authRoutes from './routes/auth';
import turmasRoutes from './routes/turmas';
import alunosRoutes from './routes/alunos';
import atividadesRoutes from './routes/atividades';
import materiaisRoutes from './routes/materiais';
import painelRoutes from './routes/painel';
import comunicadosRoutes from './routes/comunicados';
import socialRoutes from './routes/social';
import diarioRoutes from './routes/diario';
import calendarRoutes from './routes/calendar';
import relatoriosRoutes from './routes/relatorios';
import usuariosRoutes from './routes/usuarios';
import trilhasRoutes from './routes/trilhas';
import coinsRoutes from './routes/coins';
import lojaRoutes from './routes/loja';
import schoolsRoutes from './routes/schools';
import bnccRoutes from './routes/bncc';
import subjectsRoutes from './routes/subjects';
import scheduleRoutes from './routes/schedule';
import booksRoutes from './routes/books';
import provasRoutes from './routes/provas';
import peiRoutes from './routes/pei';
import materiaisAdaptadosRoutes from './routes/materiaisAdaptados';
import construtorProvasRoutes from './routes/construtorProvas';
import bancoQuestoesRoutes from './routes/bancoQuestoes';
import { errorHandler, jsonBody } from './middleware/body';
import { rejectInvalidIds } from './middleware/validIds';

dotenv.config();

const app = express();

// Cabeçalhos de segurança padrão. A API só devolve JSON e arquivos, então:
// - sem CSP (não há páginas HTML aqui);
// - arquivos podem ser lidos pelo frontend, que fica em outro endereço.
app.use(helmet({
  contentSecurityPolicy: false,
  crossOriginResourcePolicy: { policy: 'cross-origin' },
}));
app.disable('x-powered-by');

// Atrás de um proxy com HTTPS, usa o IP real do visitante (X-Forwarded-For)
// em vez do IP do proxy. TRUST_PROXY = número de proxies na frente (ex.: 1).
const trustProxy = (process.env.TRUST_PROXY || '').trim();
if (/^\d+$/.test(trustProxy)) app.set('trust proxy', Number(trustProxy));
else if (trustProxy) app.set('trust proxy', trustProxy);
const PORT = process.env.PORT || 3001;

app.use(cors({
  origin: process.env.FRONTEND_URL || 'http://localhost:3000',
  credentials: true,
}));

app.use(jsonBody);
app.use(express.urlencoded({ extended: true }));

// Routes
app.use('/api/auth', authRoutes);
app.use('/api/turmas', turmasRoutes);
app.use('/api/alunos', alunosRoutes);
app.use('/api/atividades', atividadesRoutes);
app.use('/api/materiais', materiaisRoutes);
app.use('/api/painel', painelRoutes);
app.use('/api/comunicados', comunicadosRoutes);
app.use('/api/social', socialRoutes);
app.use('/api/diario', diarioRoutes);
app.use('/api/calendar', calendarRoutes);
app.use('/api/relatorios', relatoriosRoutes);
app.use('/api/usuarios', usuariosRoutes);
app.use('/api/trilhas', trilhasRoutes);
app.use('/api/coins', coinsRoutes);
app.use('/api/loja', lojaRoutes);
app.use('/api/schools', schoolsRoutes);
app.use('/api/bncc', bnccRoutes);
app.use('/api/subjects', subjectsRoutes);
app.use('/api/schedule', scheduleRoutes);
app.use('/api/books', booksRoutes);
app.use('/api/provas', provasRoutes);
app.use('/api/pei', peiRoutes);
app.use('/api/materiais-adaptados', materiaisAdaptadosRoutes);
app.use('/api/construtor-provas', construtorProvasRoutes);
app.use('/api/banco-questoes', bancoQuestoesRoutes);

// Id malformado na URL vira 404 em todas as rotas (em vez de erro 500).
for (const router of [
  turmasRoutes, alunosRoutes, atividadesRoutes, materiaisRoutes, painelRoutes,
  comunicadosRoutes, socialRoutes, diarioRoutes, calendarRoutes, relatoriosRoutes,
  usuariosRoutes, trilhasRoutes, coinsRoutes, lojaRoutes, schoolsRoutes, bnccRoutes,
  subjectsRoutes, scheduleRoutes, booksRoutes, provasRoutes, peiRoutes, materiaisAdaptadosRoutes, construtorProvasRoutes, bancoQuestoesRoutes,
]) rejectInvalidIds(router, { allowMe: router === alunosRoutes });

app.get('/api/health', (_, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

app.use(errorHandler);

const server = app.listen(PORT, () => {
  console.log(`🚀 Servidor Colégio Cristão iniciado na porta ${PORT}`);
});
// O padrão do Node corta a requisição aos 5 minutos: um livro de 400 MB numa
// internet lenta demora mais que isso para ser enviado.
server.requestTimeout = 60 * 60 * 1000;

export default app;
