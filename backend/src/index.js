const express = require("express");
const cors = require("cors");
const multer = require("multer");

const authRoutes = require("./routes/authRoutes");
const dashboardRoutes = require("./routes/dashboardRoutes");
const createCrudRouter = require("./routes/entityCrud");
const pool = require("./lib/db");
const { executarMigracoes } = require("./database/runner");
const { opcoesCors } = require("./lib/corsOrigens");
const { authRequired, authorizeRoles } = require("./middlewares/auth");

// Fase 2 (roadmap de competitividade): automações por e-mail — resumo diário
// de pendências para coordenadores e lembrete de aula do dia seguinte para
// instrutores. Ver backend/src/jobs/.
const { iniciarAgendamentos } = require("./jobs/scheduler");
const {
  erroDeConexao,
  iniciarMonitoramento,
  marcarMigracoesOk,
  registrarTentativaMigracao,
  protecaoIndisponibilidade,
  snapshot: snapshotSaude,
  sondarBanco,
} = require("./lib/saudeBanco");
const { statusBackup } = require("./services/backupService");
const registroJobs = require("./lib/registroJobs");

// Sprint 5: Analytics

// Sprint 4: Admin (super_admin)
// Sprint 1: middleware de isolamento multi-tenant
// Sprint 1: middleware de isolamento multi-tenant (import único)
const { clientMiddleware } = require("./middlewares/clientMiddleware");

const jornadasEtapasRoutes = require("./routes/jornadasEtapasRoutes");
const jornadasDesenvolvimentoRoutes = require("./routes/jornadasDesenvolvimentoRoutes");
const acoesDesenvolvimentoRoutes = require("./routes/acoesDesenvolvimentoRoutes");
const coachingPlanosRoutes = require("./routes/coachingPlanosRoutes");

// FIX 1: importar a rota de jornada-participantes (estava faltando)
const jornadaParticipantesRoutes = require("./routes/jornadaParticipantesRoutes");

// Cadastro único de pessoas — Fase 0 (22/09/2026)
const pessoasRoutes = require("./routes/pessoasRoutes");

// Coaching individual + KPIs do Ambiente Metodologia (20/09/2026)
const coachingIndividualRoutes = require("./routes/coachingIndividualRoutes");
const metodologiaKpisRoutes = require("./routes/metodologiaKpisRoutes");
// Perfil comportamental (Lobo/Gato/Tubarão/Águia + DISC) — mesmo pacote, pedido do Ramon
const perfilComportamentalRoutes = require("./routes/perfilComportamentalRoutes");
// Lista de clientes exclusiva da Metodologia (20/09/2026, pedido do Ramon) —
// nunca vinculada à tabela `clientes` da Treinamento, ver migrate.js passo 42.
const metodologiaClientesRoutes = require("./routes/metodologiaClientesRoutes");
const oficinaTalentosRoutes = require("./routes/oficinaTalentosRoutes");
const oficinaTalentosPublicRoutes = require("./routes/oficinaTalentosPublicRoutes");
const jornadaPresencaRoutes = require("./routes/jornadaPresencaRoutes");
const jornadaDesenvolvimentoRoutes = require("./routes/jornadaDesenvolvimentoRoutes");
const trilhaPessoasRoutes = require("./routes/trilhaPessoasRoutes");
const turmaPresencaGradeRoutes = require("./routes/turmaPresencaGradeRoutes");
const capacidadeRoutes = require("./routes/capacidadeRoutes");
const acessoInicialRoutes = require("./routes/acessoInicialRoutes");
const avisosRoutes = require("./routes/avisosRoutes");
const fechamentoCtrl = require("./controllers/fechamentoMensalController");

// Sprint 3: Trilhas relacionais, Certificados

const {
  getDashboardTreinamentos,
  exportarTreinamentos,
} = require("./controllers/dashboardTreinamentosController");

const {
  listarResumoGeral,
  obterResumoPorTreinamento,
  exportarRelatorioPresenca,
} = require("./controllers/presencaResumoController");

const { listarAuditoriaHandler } = require("./controllers/auditoriaController");

const {
  obterMural,
  criarPublicacaoHandler,
  editarPublicacaoHandler,
  excluirPublicacaoHandler,
} = require("./controllers/muralController");

const {
  listarHandler: listarNecessidadesHandler,
  criarHandler: criarNecessidadeHandler,
  editarHandler: editarNecessidadeHandler,
  excluirHandler: excluirNecessidadeHandler,
} = require("./controllers/necessidadesController");

// Pacote Salas/Assistente/CPF/Horas/Farol MPT (15/09/2026)
const { tenantScopeFor } = require("./lib/tenantScope");

// FIX 2 + 3: importar o controller dedicado da biblioteca
// (resolve o upload e os campos categoria/publico/status que o createCrudRouter ignorava)
const { pastaUploads, exigirAssinatura } = require("./lib/uploadAssinado");

const app = express();

// Varredura 20/10/2026: o portal roda atrás do proxy do Railway. Sem isto o
// Express enxerga o IP do proxy em req.ip, então o IP gravado na Auditoria era
// o mesmo para todo mundo e não dava para limitar tentativas por IP.
app.set("trust proxy", 1);
app.disable("x-powered-by");
// O5 etapa 2: com o repasse de /api pela Vercel, o IP real do usuário vem num cabeçalho assinado por segredo (lib/ipProxy.js).
app.use(require("./lib/ipProxy").ipViaProxyConfiavel);

// Cabeçalhos de segurança básicos (sem dependência nova). A API só devolve JSON
// e arquivos para download; nada aqui precisa ser embutido em outra página.
app.use((req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("Strict-Transport-Security", "max-age=15552000; includeSubDomains");
  next();
});
// Pacote 2 (débito técnico, 2026-09): esta instância genérica (planilhas de
// importação — participantes, R&S) não tinha nenhum limite de tamanho — um
// arquivo enorme enviado por qualquer usuário autenticado consumia memória
// do processo inteiro (multer.memoryStorage carrega tudo em RAM) antes de
// qualquer validação de conteúdo. 15MB é folgado para uma planilha real.
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 15 * 1024 * 1024 } });

// Pacote 2: wrapper único para transformar erro de multer (tipo/tamanho) em
// JSON 400 — sem isso, o erro cai no handler padrão do Express (HTML) em
// qualquer rota de upload. Usado nas rotas de planilha; a Biblioteca já tinha
// o próprio wrapper inline desde o Pacote 1.
function comUploadTratado(multerMiddleware) {
  return (req, res, next) => {
    multerMiddleware(req, res, (err) => {
      if (err) {
        const tamanho = err.code === "LIMIT_FILE_SIZE";
        return res.status(400).json({
          ok: false,
          message: tamanho ? "Arquivo maior que o limite permitido (15MB)." : (err.message || "Falha no upload do arquivo"),
        });
      }
      return next();
    });
  };
}

// Pacote 1 (correções críticas, 2026-09): upload da Biblioteca com allowlist
// de extensão + limite de tamanho. Antes usava o `upload` genérico acima —
// que também serve os importadores de planilha (.xlsx/.xls/.csv) — sem
// nenhuma checagem de tipo, então qualquer arquivo (incluindo executáveis)
// podia ser salvo em disco e servido de volta publicamente. Instância própria
// para não afetar as rotas de importação de planilha.
const EXTENSOES_BIBLIOTECA_PERMITIDAS = [
  ".pdf", ".doc", ".docx", ".xls", ".xlsx", ".ppt", ".pptx", ".txt", ".csv",
  ".jpg", ".jpeg", ".png", ".gif", ".mp4", ".zip",
];
const uploadBiblioteca = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024 }, // 25MB
  fileFilter: (req, file, cb) => {
    const ext = require("path").extname(file.originalname || "").toLowerCase();
    if (!EXTENSOES_BIBLIOTECA_PERMITIDAS.includes(ext)) {
      return cb(new Error(`Tipo de arquivo não permitido: ${ext || "(sem extensão)"}`));
    }
    return cb(null, true);
  },
});

app.use(cors(opcoesCors()));

// Resiliência (21/10/2026): com o banco fora (ou as migrações ainda rodando) as
// rotas /api respondem 503 na hora, com mensagem clara — em vez de o navegador
// esperar minutos. Fica logo depois do CORS para o 503 chegar legível ao
// frontend. Só /api/health* continua respondendo. Ver lib/saudeBanco.js.
app.use(protecaoIndisponibilidade);
// Tela de saúde (O7): anota as respostas 5xx para o Super Admin ver em /admin/saude. Não altera nenhuma resposta.
app.use(registroJobs.monitorar5xx);

// Verificações de saúde — sem login, sem tocar nos dados.
//  /api/health        → o processo está de pé (SEMPRE 200; use no healthcheck
//                        da hospedagem, para ela não reiniciar o servidor só
//                        porque o banco caiu).
//  /api/health/banco  → 200 se o banco responde, 503 se não (use no monitor
//                        externo de disponibilidade, ex.: UptimeRobot).
//  /api/health/backup → 503 se o último backup externo tem mais de 36 h.
app.get("/api/health", (req, res) => {
  res.json({ status: "ok", ...snapshotSaude() });
});
app.get("/api/health/banco", async (req, res) => {
  const ok = await sondarBanco();
  res.status(ok ? 200 : 503).json({ status: ok ? "ok" : "fora", ...snapshotSaude() });
});
app.get("/api/health/backup", (req, res) => {
  const st = statusBackup();
  if (!st.configurado) return res.json({ status: "desligado" });
  const horas = st.horas_desde_ultimo_ok;
  if (horas !== null && horas > 36) {
    return res.status(503).json({ status: "atrasado", horas_desde_ultimo_ok: horas });
  }
  return res.json({
    status: horas === null ? "sem_registro" : "ok",
    horas_desde_ultimo_ok: horas,
    ultimo_ok: st.ultimo ? st.ultimo.ok : null,
  });
});

// O5 etapa 2: diagnóstico do repasse da Vercel — mostra só o que ESTA chamada trouxe (o próprio IP de quem consulta).
app.get("/api/health/ip", (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  return res.json({
    ip: req.ip,
    via_proxy_confiavel: !!req.viaProxyConfiavel,
    ...(req.diagnosticoProxy || {}),
    x_forwarded_for: String(req.headers["x-forwarded-for"] || ""),
  });
});

// Relatório de presença (Gestão de Turmas): a tela manda ao servidor TODAS as
// linhas já filtradas/calculadas e o servidor só monta o .xlsx. Com o período
// do ano inteiro (230+ turmas) o corpo passa dos 100 KB que o Express aceita
// por padrão e dava "PayloadTooLargeError". Limite maior SÓ nesta rota (as
// demais continuam em 100 KB) e depois do login, para não aceitar corpo
// grande de quem nem está autenticado.
app.use("/api/presenca-resumo/exportar-relatorio", authRequired, express.json({ limit: "10mb" }));
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
// Corpo grande demais em qualquer rota: responde em JSON com texto claro, em
// vez do HTML cru com os caminhos internos do servidor que aparecia na tela.
app.use((err, req, res, next) => {
  if (err && err.type === "entity.too.large") {
    return res.status(413).json({
      ok: false,
      message: "Os dados enviados são grandes demais para esta operação. Tente com um recorte menor (por exemplo, um período mais curto).",
    });
  }
  return next(err);
});
// Arquivos enviados (Biblioteca) são PRIVADOS (16/10/2026). Antes, qualquer
// pessoa com o endereço abria o arquivo, sem login. Agora o /uploads só
// responde com um link assinado e de curta duração (5 min), gerado pela rota
// autenticada GET /api/biblioteca/:id/arquivo-url — que confere empresa,
// cliente e perfil de quem pede. Sem assinatura (ou vencida): 403.
// A pasta fica em UPLOADS_DIR ou ./uploads; no Railway, monte um volume em
// /app/uploads para os arquivos sobreviverem aos deploys.
app.use(
  "/uploads",
  (req, res, next) => {
    // Arquivos enviados nunca são interpretados pelo navegador como página
    // (HTML/script): sempre tratados como o tipo declarado, sem "adivinhar".
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "private, no-store");
    // 21/10/2026: o portal (Vercel) mostra a folha da prova/PDF dentro de um
    // <iframe> apontando para este endereço (Railway). O "X-Frame-Options:
    // DENY" global (varredura de 20/10) bloqueava isso — o navegador mostrava
    // "A conexão com ...railway.app foi recusada". Aqui, e só aqui, liberamos
    // a incorporação pelas páginas do próprio portal. O arquivo continua
    // exigindo o link assinado de 5 min (exigirAssinatura, logo abaixo).
    // FRAME_ANCESTORS (opcional, separado por espaço) troca a lista padrão —
    // útil se o portal ganhar domínio próprio.
    const ancestrais = (process.env.FRAME_ANCESTORS || "https://*.vercel.app").trim();
    res.removeHeader("X-Frame-Options");
    res.setHeader("Content-Security-Policy", `frame-ancestors 'self' ${ancestrais}`);
    next();
  },
  exigirAssinatura,
  express.static(pastaUploads(), { index: false, dotfiles: "deny" })
);
// Sprint 1: clientMiddleware aplicado globalmente — popula req.empresaId
// via empresa_id do JWT para todas as rotas protegidas
app.use(clientMiddleware);

app.get(
  "/api/dashboard/treinamentos",
  authRequired,
  // Pacote Superintendente (24/09/2026): adicionado "superintendente" — ela
  // vê o Dashboard de todos os tenants (getDashboardTreinamentos já usa
  // tenantScopeFor). Sem isso ela recebia 403 antes mesmo de chegar ao
  // controller.
  authorizeRoles("coordenador", "supervisor", "superintendente"),
  getDashboardTreinamentos
);

app.get(
  "/api/dashboard/treinamentos/exportar",
  authRequired,
  authorizeRoles("coordenador", "supervisor", "superintendente"),
  exportarTreinamentos
);

// Progresso das jornadas de desenvolvimento (04/11/2026): só números agregados
// (nenhum nome de participante). Dashboard (resumo) e Mapa de Desenvolvimento
// (detalhe) leem a MESMA conta da grade de presença. Coordenação, supervisão e
// superintendência veem o agregado; o detalhe por pessoa segue só na Metodologia.
app.get(
  "/api/dashboard/jornadas-progresso",
  authRequired,
  authorizeRoles("coordenador", "supervisor", "superintendente", "metodologia"),
  async (req, res) => {
    try {
      const { empresaId } = tenantScopeFor(req, { crossTenantRoles: ["superintendente"] });
      const { calcularProgressoJornadas } = require("./services/progressoJornadasService");
      const dados = await calcularProgressoJornadas({ empresaId });
      return res.json({ ok: true, ...dados });
    } catch (e) {
      console.error("[jornadas-progresso]", e.message || e);
      return res.status(500).json({ ok: false, message: "Erro ao carregar o progresso das jornadas." });
    }
  }
);

// Comprovação MPT por subdivisão (04/11/2026): horas por pessoa (jornadas + turmas com subtipo) contra a
// meta interna do ambiente. O agregado (sem nomes) é lido por coordenação, supervisão, superintendência e
// Metodologia; pessoas, evidência e metas ficam só com a Metodologia.
const mptController = require("./controllers/mptController");
app.get(
  "/api/mpt/resumo",
  authRequired,
  authorizeRoles("coordenador", "supervisor", "superintendente", "metodologia"),
  mptController.resumo
);
app.get(
  "/api/mpt/pessoas",
  authRequired,
  authorizeRoles("metodologia"),
  mptController.pessoas
);
app.get(
  "/api/mpt/dossie",
  authRequired,
  authorizeRoles("metodologia"),
  mptController.dossie
);
app.get(
  "/api/mpt/metas",
  authRequired,
  authorizeRoles("coordenador", "supervisor", "superintendente", "metodologia"),
  mptController.listarMetas
);
app.put("/api/mpt/metas", authRequired, authorizeRoles("metodologia"), mptController.salvarMeta);
app.delete("/api/mpt/metas", authRequired, authorizeRoles("metodologia"), mptController.removerMeta);

// Fonte única de presença + status de turma (cronograma > legado > snapshot),
// usada pelas páginas Presenças e Treinamentos.
app.get(
  "/api/presenca-resumo",
  authRequired,
  // Pacote Superintendente: ela vê a Gestão de Turmas de todos os tenants
  // (presencaResumoController.js já tem "superintendente" no
  // CROSS_TENANT_ROLES, junto com assistente_treinamento).
  // 23/10/2026: o analista de conteúdo só LÊ a lista de turmas (precisa saber o que foi realizado para criar o material).
  authorizeRoles("coordenador", "supervisor", "instrutor", "treinando", "assistente_treinamento", "superintendente", "analista_conteudo"),
  listarResumoGeral
);
app.get(
  "/api/presenca-resumo/:treinamento_id",
  authRequired,
  authorizeRoles("coordenador", "supervisor", "instrutor", "assistente_treinamento", "superintendente", "analista_conteudo"),
  obterResumoPorTreinamento
);

// Pedido do Ramon (29/09/2026): relatório da tela Gestão de Turmas
// (Presenças) "melhor estruturado" — recebe as linhas já filtradas/calculadas
// pelo front (mesma lógica de sempre) e devolve um .xlsx com cabeçalho
// agrupado, tipos de verdade e cor por status/faixa de presença.
app.post(
  "/api/presenca-resumo/exportar-relatorio",
  authRequired,
  authorizeRoles("coordenador", "supervisor", "instrutor", "assistente_treinamento", "analista_conteudo", "superintendente"),
  exportarRelatorioPresenca
);

app.get(
  "/api/auditoria",
  authRequired,
  authorizeRoles("coordenador", "superintendente"),
  listarAuditoriaHandler
);

// Mural da turma: publicações manuais + eventos derivados (avaliação
// publicada, material adicionado, chamada concluída). Ver
// backend/src/services/muralResolver.js.
app.get(
  "/api/turma-mural/:treinamento_id",
  authRequired,
  authorizeRoles("coordenador", "supervisor", "instrutor", "analista_conteudo", "treinando"),
  obterMural
);
app.post(
  "/api/turma-mural/:treinamento_id",
  authRequired,
  authorizeRoles("coordenador", "supervisor", "instrutor", "analista_conteudo"),
  criarPublicacaoHandler
);
app.put(
  "/api/turma-mural/publicacao/:id",
  authRequired,
  authorizeRoles("coordenador", "supervisor", "instrutor", "analista_conteudo"),
  editarPublicacaoHandler
);
app.delete(
  "/api/turma-mural/publicacao/:id",
  authRequired,
  authorizeRoles("coordenador", "supervisor", "instrutor", "analista_conteudo"),
  excluirPublicacaoHandler
);

// Fase 1 do ciclo ISO 10015: necessidade de treinamento (antes de a turma
// existir). Ver backend/src/services/necessidadesResolver.js.
app.get(
  "/api/necessidades",
  authRequired,
  authorizeRoles("coordenador", "supervisor", "superintendente"),
  listarNecessidadesHandler
);
app.post(
  "/api/necessidades",
  authRequired,
  authorizeRoles("coordenador", "supervisor", "superintendente"),
  criarNecessidadeHandler
);
app.put(
  "/api/necessidades/:id",
  authRequired,
  authorizeRoles("coordenador", "supervisor", "superintendente"),
  editarNecessidadeHandler
);
app.delete(
  "/api/necessidades/:id",
  authRequired,
  authorizeRoles("coordenador", "superintendente"),
  excluirNecessidadeHandler
);

app.get("/api", async (req, res) => {
  try {
    await pool.query("SELECT 1");
    res.json({ status: "API Portal T&D online" });
  } catch (error) {
    console.error("[index]", error.message || error);
    res.status(500).json({
      status: "API online sem conexão com banco"});
  }
});

app.use("/api/auth", authRoutes);

// ATENÇÃO: este app.use(prefixo) roda para QUALQUER rota que comece com
// /api/dashboard, incluindo /api/dashboard/resumo-executivo (definida mais
// abaixo, linha ~1944) — não só a rota "/" de dashboardRoutes. Achado no
// Pacote Superintendente (24/09/2026): "superintendente" faltava aqui, então
// ela recebia 403 nesse gate antes mesmo de chegar na rota de
// resumo-executivo (que já autorizava "superintendente" há mais tempo, mas
// nunca era alcançada por causa deste gate anterior).
app.use(
  "/api/dashboard",
  authRequired,
  authorizeRoles("coordenador", "supervisor", "superintendente"),
  dashboardRoutes
);

app.use(
  "/api/clientes",
  createCrudRouter({
    table: "clientes",
    fields: ["nome", "segmento", "status", "gestor", "descricao"],
    orderBy: "nome ASC",
    multiTenant: true, // Sprint 1
    // 24/11/2026: clientes cadastrados pelo R&S (origem = 'rs') não aparecem na lista de clientes do T&D.
    listFiltro: () => ({ sql: "(origem IS NULL OR origem <> 'rs')", params: [] }),
    listMiddlewares: [authRequired, authorizeRoles("coordenador", "supervisor", "instrutor", "analista_conteudo")],
    createMiddlewares: [authRequired, authorizeRoles("coordenador", "supervisor")],
    updateMiddlewares: [authRequired, authorizeRoles("coordenador", "supervisor")],
    deleteMiddlewares: [authRequired, authorizeRoles("coordenador")],
  })
);

// Pacote 25: usuários — código em routes/usuariosRoutes.js
require("./routes/usuariosRoutes").registrar({ app });

// Pacote 25: treinamentos — código em routes/treinamentosRoutes.js
require("./routes/treinamentosRoutes").registrar({ app, comUploadTratado, upload });

// Pacote 25: avaliações e biblioteca — código em routes/avaliacoesBibliotecaRoutes.js
require("./routes/avaliacoesBibliotecaRoutes").registrar({ app, uploadBiblioteca });

// Pacote 25: analytics e administração — código em routes/analyticsAdminRoutes.js
require("./routes/analyticsAdminRoutes").registrar({ app });

// ─────────────────────────────────────────────────────────────────────────────

// Sprint 1: authRequired adicionado — esta rota estava sem proteção
// Fase 4 (isolamento multi-tenant): faltava authorizeOceanAccess aqui — era
// a única das 4 rotas do Oceano sem essa checagem, então qualquer usuário
// autenticado (mesmo sem o perfil/flag do Oceano) conseguia ler/criar/editar/
// excluir etapas de jornada. O isolamento por empresa continuava valendo
// (não vazava dado de outro tenant), mas o controle de acesso ao módulo
// Oceano em si estava furado para este uma rota.
//
// Módulo Metodologia e Desenvolvimento (16/09/2026): authorizeOceanAccess
// (perfil coordenador/superintendente + flag pode_acessar_oceano_desenvolvimento)
// foi substituído por authorizeRoles("metodologia") — perfil dedicado, sem
// flag, mesmo padrão do módulo R&S.
app.use("/api/jornadas-etapas", authRequired, authorizeRoles("metodologia"), jornadasEtapasRoutes);
app.use("/api/jornadas-desenvolvimento", authRequired, authorizeRoles("metodologia"), jornadasDesenvolvimentoRoutes);
app.use("/api/acoes-desenvolvimento", authRequired, authorizeRoles("metodologia"), acoesDesenvolvimentoRoutes);
app.use("/api/coaching-planos", authRequired, authorizeRoles("metodologia"), coachingPlanosRoutes);

// FIX 1: rota de jornada-participantes registrada junto com as rotas do Oceano
app.use("/api/jornada-participantes", authRequired, authorizeRoles("metodologia"), jornadaParticipantesRoutes);

// Cadastro único de pessoas — Fase 0 (22/09/2026): só a busca por enquanto,
// preparação pra Fase 2 (nenhuma tela chama isto ainda). Sem
// authorizeRoles porque precisa ficar disponível pra qualquer tela de
// cadastro do portal (Turmas, Mapa de Desenvolvimento, Tripulação,
// Usuários, RS) — o filtro por empresa vem do clientMiddleware
// (req.empresaId, aplicado globalmente acima) e o CPF já sai mascarado
// para quem não tem perfil autorizado (ver pessoasController.js).
app.use("/api/pessoas", authRequired, pessoasRoutes);

// Códigos de primeiro acesso dos treinandos (21/10/2026) — troca a senha única
// por um código individual; a coordenação gera, renova e baixa a lista.
// Sino de avisos (21/10/2026) — qualquer perfil logado; só vê os próprios avisos.
app.use("/api/avisos", authRequired, avisosRoutes);
// Sequência de chamadas em dia (21/10/2026) — só o instrutor, só os próprios dados.
app.get("/api/minha-sequencia", authRequired, authorizeRoles("instrutor"), require("./controllers/sequenciaController").minhaSequencia);

// Fechamento mensal por cliente (21/10/2026). Ler/exportar: coordenação e superintendência;
// fechar/reabrir: só coordenador e supervisor.
const FECH_LER = authorizeRoles("coordenador", "supervisor", "superintendente");
const FECH_ESCREVER = authorizeRoles("coordenador", "supervisor");
app.get("/api/fechamento-mensal/panorama", authRequired, FECH_LER, fechamentoCtrl.panorama);
app.get("/api/fechamento-mensal/exportar", authRequired, FECH_LER, fechamentoCtrl.exportar);
app.get("/api/fechamento-mensal", authRequired, FECH_LER, fechamentoCtrl.obter);
app.post("/api/fechamento-mensal", authRequired, FECH_ESCREVER, fechamentoCtrl.fechar);
app.delete("/api/fechamento-mensal", authRequired, FECH_ESCREVER, fechamentoCtrl.reabrir);
app.use("/api/acesso-inicial", authRequired, authorizeRoles("coordenador", "supervisor", "assistente_treinamento"), acessoInicialRoutes);

// Coaching individual + KPIs do Ambiente Metodologia (20/09/2026, pedido do
// Ramon) — trilha à parte, pessoa a pessoa, e o endpoint de agregação dos
// faróis (adesão ao cronograma, cobertura por cliente, coaching, MPT
// provisório). Mesmo padrão de acesso do resto do módulo.
app.use("/api/coaching-individual", authRequired, authorizeRoles("metodologia"), coachingIndividualRoutes);
app.use("/api/metodologia-kpis", authRequired, authorizeRoles("metodologia"), metodologiaKpisRoutes);
app.use("/api/perfis-comportamentais", authRequired, authorizeRoles("metodologia"), perfilComportamentalRoutes);
app.use("/api/metodologia-clientes", authRequired, authorizeRoles("metodologia"), metodologiaClientesRoutes);

// Oficina de Talentos (13/10/2026, pedido do Ramon) — turmas e inscrições da
// Metodologia. A gestão exige login (perfil metodologia); o link de inscrição
// é PÚBLICO e fica em /api/public/oficina, com limite de tentativas próprio.
app.use("/api/oficina-talentos", authRequired, authorizeRoles("metodologia"), oficinaTalentosRoutes);
app.use("/api/public/oficina", oficinaTalentosPublicRoutes);

// Jornadas — encontros e presença por pessoa (Fase 1, 13/10/2026). Só a
// Metodologia lança a chamada (decisão D do Ramon); super_admin passa pelo
// authorizeRoles. Isolamento por empresa dentro do controller (via jornada).
app.use("/api/jornada-presenca", authRequired, authorizeRoles("metodologia"), jornadaPresencaRoutes);
// Jornadas — desenvolvimento por etapa e evolução (Fase 2, 16/10/2026). Só a Metodologia lança;
// o Perfil 360 lê o resumo pelo pessoasController. Isolamento por empresa dentro do controller.
app.use("/api/jornada-desenvolvimento", authRequired, authorizeRoles("metodologia"), jornadaDesenvolvimentoRoutes);
// Trilhas por pessoa (Fase 3, 16/10/2026) — participantes e progresso lançados pela Metodologia.
app.use("/api/trilha-pessoas", authRequired, authorizeRoles("metodologia"), trilhaPessoasRoutes);

// Treinamentos — grade de presença da turma (pessoas × aulas), PDF e Excel
// (13/10/2026). Mesmos perfis da chamada por aula; super_admin passa.
// Isolamento por ambiente dentro do controller (via turma).
app.use(
  "/api/turma-presenca",
  authRequired,
  authorizeRoles("coordenador", "supervisor", "instrutor", "assistente_treinamento", "analista_conteudo"),
  turmaPresencaGradeRoutes
);

// Capacidade x Realizado (CH por instrutor / CH efetiva do time) — o
// controller e a migration já existiam, mas nunca tinham sido conectados:
// faltava tanto o serviço (backend/src/services/capacidadeResolver.js, agora
// criado) quanto este app.use(). Calculado 100% a partir do que já é
// registrado no fluxo normal (turma criada + cronograma/chamada) — não exige
// nenhum lançamento manual adicional do instrutor ou da coordenação.
// Varredura 20/10/2026: supervisor e superintendente só LEEM a capacidade; quem
// altera a regra padrão e as metas por instrutor é a coordenação (antes, o
// supervisor também conseguia gravar e apagar metas).
app.use(
  "/api/capacidade",
  authRequired,
  authorizeRoles("coordenador", "supervisor", "superintendente"),
  (req, res, next) => {
    if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return next();
    return authorizeRoles("coordenador")(req, res, next);
  },
  capacidadeRoutes
);

// Conteúdo, Célula baby, Rotina/Radar/Provas e Instrutores/Desempenho: movidos para src/routes/ em 04/12/2026 (mesma ordem de registro).
require("./routes/conteudoRoutes").registrar({ app });
require("./routes/rotinaRoutes").registrar({ app, upload, comUploadTratado });
require("./routes/instrutoresRoutes").registrar({ app });

// Rotas dos módulos R&S, Núcleo (NUSPSI) e RH: movidas para src/routes/ em 03/12/2026 (mesma ordem de registro).
require("./routes/rsRoutes").registrar({ app, upload, comUploadTratado });
require("./routes/nuspRoutes").registrar({ app, upload, comUploadTratado });
require("./routes/rhRoutes").registrar({ app, upload, comUploadTratado });

// Usuários do R&S: gerenciados em /api/usuarios (Gestão de Usuários) — os atalhos
// /api/rs/usuarios foram removidos em 14/10/2026.
// ─────────────────────────────────────────────────────────────────────────────

// Pacote 25: jobs, conquistas e saúde — código em routes/jobsConquistasSaudeRoutes.js
require("./routes/jobsConquistasSaudeRoutes").registrar({ app });

const PORT = process.env.PORT || 3000;

// Migrações com nova tentativa: se o banco estiver inalcançável (falha de rede
// ou do provedor), espera e tenta de novo (5 s, 10 s... até 60 s) em vez de
// encerrar o processo e entrar em loop de reinício. Erro de SQL/código (não de
// conexão) continua derrubando o processo, como antes, para não esconder defeito.
async function aplicarMigracoesComTentativas() {
  let espera = 5000;
  for (;;) {
    registrarTentativaMigracao();
    try {
      await executarMigracoes();
      return;
    } catch (error) {
      if (!erroDeConexao(error)) throw error;
      console.error(`[boot] Banco indisponível (${error.code || error.message}). Nova tentativa das migrações em ${espera / 1000}s.`);
      await new Promise((r) => setTimeout(r, espera));
      espera = Math.min(espera * 2, 60000);
    }
  }
}

// Erros soltos de conexão (ex.: o banco derruba uma conexão ociosa) não podem
// matar o servidor; qualquer outro erro inesperado continua encerrando o
// processo, que a hospedagem reinicia limpo.
process.on("unhandledRejection", (motivo) => {
  console.error("[boot] Promessa rejeitada sem tratamento:", motivo);
  registroJobs.registrarErro({ origem: "promessa_rejeitada", mensagem: motivo && motivo.message ? motivo.message : String(motivo) });
});
process.on("uncaughtException", (error) => {
  console.error("[boot] Exceção não tratada:", error);
  registroJobs.registrarErro({ origem: "excecao", mensagem: error && error.message });
  if (!erroDeConexao(error)) process.exit(1);
});

async function iniciarAplicacao() {
  iniciarMonitoramento();

  // Abre a porta ANTES das migrações: assim /api/health responde e o restante
  // da API devolve 503 claro enquanto o banco não está pronto.
  app.listen(PORT, () => {
    console.log(`Servidor rodando na porta ${PORT}`);
  });

  try {
    await aplicarMigracoesComTentativas();
    marcarMigracoesOk();
    iniciarAgendamentos();
  } catch (error) {
    console.error("Erro crítico ao iniciar o servidor:", error);
    process.exit(1);
  }
}

// 26/11/2026: só abre a porta e roda migrações/agendamentos quando o arquivo é executado direto
// (`node src/index.js`, como o Railway faz). Quando outro arquivo faz `require("./index")` (os testes
// automatizados), o app é só exportado, sem efeitos colaterais.
if (require.main === module) {
  iniciarAplicacao();
}

module.exports = { app, iniciarAplicacao };
