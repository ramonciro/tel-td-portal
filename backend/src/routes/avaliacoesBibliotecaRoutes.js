/**
 * avaliacoesBibliotecaRoutes.js — Presenças, avaliações/NPS, materiais avaliativos, biblioteca, trilhas, certificados e Minhas Turmas.
 * Cortado do index.js (Pacote 25, 18/12/2026): código movido sem alteração, na MESMA posição de registro (a ordem das rotas
 * importa e é travada pelo tests/rotas-inventario.test.js).
 */
const createCrudRouter = require("../routes/entityCrud");
const pool = require("../lib/db");
const { authRequired, authorizeRoles } = require("../middlewares/auth");
const { lancarAvaliacaoParaTurma } = require("../controllers/avaliacoesLoteController");
const { CRITERIOS: NPS_CRITERIOS } = require("../lib/npsQuestionario");
const { getFrequenciaIndividual } = require("../controllers/frequenciaIndividualController");
const { listAvaliacoesTreinandos, listNpsDisponivel, createAvaliacaoTreinando } = require("../controllers/avaliacoesTreinandosController");
const { listMateriaisAvaliativos, listMateriaisAvaliativosDisponiveis, createMaterialAvaliativo, updateMaterialAvaliativo, deleteMaterialAvaliativo } = require("../controllers/materiaisAvaliativosController");
const { listRespostasAvaliativas, createRespostaAvaliativa, updateRespostaAvaliativa, deleteRespostaAvaliativa } = require("../controllers/respostasAvaliativasController");
const { listBiblioteca, arquivoUrlBiblioteca, createBiblioteca, updateBiblioteca, deleteBiblioteca, uploadBibliotecaArquivo } = require("../controllers/bibliotecaController");
const { listTrilhas, getProgressoBulk, getTrilha, createTrilha, updateTrilha, deleteTrilha, getProgresso, exportarProgresso, marcarEtapaConcluida } = require("../controllers/trilhasRelacionaisController");
const { listCertificados, verificarCertificado, previewCertificado, emitirCertificado } = require("../controllers/certificadosController");
const { condicaoInstrutor } = require("../lib/instrutoresTurma");

function registrar({ app, uploadBiblioteca }) {
app.use(
  "/api/presencas",
  createCrudRouter({
    table: "presencas",
    multiTenant: true, // antes sem isolamento — presenças de tenants diferentes ficavam misturadas
    fields: [
      "treinamento_id",
      "data_chamada",
      "treinando_nome",
      "presente",
      "status",
      "justificativa",
    ],
    orderBy: "id DESC",
    listMiddlewares: [authRequired, authorizeRoles("coordenador", "supervisor", "instrutor")],
    createMiddlewares: [authRequired, authorizeRoles("coordenador", "supervisor", "instrutor")],
    updateMiddlewares: [authRequired, authorizeRoles("coordenador", "supervisor", "instrutor")],
    deleteMiddlewares: [authRequired, authorizeRoles("coordenador", "supervisor")],
    auditoria: {
      entidade: "presenca",
      resumoEditar: (antes, depois) =>
        `Editou retroativamente a chamada de "${antes?.treinando_nome || "?"}" em ${antes?.data_chamada || "?"} (de "${antes?.status || "?"}" para "${depois.status || antes?.status || "?"}")`,
      resumoExcluir: (antes) => `Excluiu o registro de chamada de "${antes?.treinando_nome || "?"}" em ${antes?.data_chamada || "?"}`,
    },
  })
);

/**
 * Fase 4 (isolamento multi-tenant, 08/09/2026): o CRUD de /api/avaliacoes já
 * é multiTenant (empresa_id da própria linha é validado certinho), mas
 * nunca conferia se o `treinamento_id` enviado pertence à mesma empresa —
 * um coordenador conseguia criar/editar uma avaliação com empresa_id=A
 * (a sua) mas treinamento_id apontando pra uma turma de outra empresa. A
 * própria linha continuava "invisível" pro dashboard de quem criou (que
 * filtra por avaliacoes.empresa_id), mas o analyticsController (NPS,
 * efetividade, resumo) junta avaliacoes com treinamentos e filtra pelo
 * empresa_id de TREINAMENTOS — essa nota fabricada acabava contaminando
 * o NPS/efetividade da OUTRA empresa.
 */
async function validarTreinamentoDaAvaliacao(data, req) {
  if (data.treinamento_id && req.empresaId) {
    const [rows] = await pool.query(
      `SELECT id FROM treinamentos WHERE id = ? AND empresa_id = ? LIMIT 1`,
      [data.treinamento_id, req.empresaId]
    );
    if (!rows.length) {
      const erro = new Error("O treinamento informado não pertence à sua empresa.");
      erro.status = 400;
      throw erro;
    }
  }
  return data;
}

// 19/10/2026: lança a avaliação (nota em branco) para todos os participantes da turma.
// Fica ANTES do CRUD de /api/avaliacoes para não ser engolida pela rota /:id.
app.post(
  "/api/avaliacoes-lote",
  authRequired,
  authorizeRoles("coordenador", "supervisor", "instrutor", "analista_conteudo"),
  lancarAvaliacaoParaTurma
);

// Perguntas do questionário de NPS (mantidas no servidor para a tela e a validação não divergirem).
app.get("/api/nps-questionario", authRequired, (req, res) => res.json({ criterios: NPS_CRITERIOS }));

app.use(
  "/api/avaliacoes",
  createCrudRouter({
    table: "avaliacoes",
    multiTenant: true, // antes sem isolamento — notas de tenants diferentes ficavam misturadas
    beforeWrite: validarTreinamentoDaAvaliacao, // Fase 4
    fields: [
      "treinamento_id",
      "titulo",
      "nota_nps",
      "nota_qualidade",
      "nota_prova",
      "observacoes",
      "comentario",
      "treinando_nome",
    ],
    orderBy: "id DESC",
    listMiddlewares: [authRequired, authorizeRoles("coordenador", "supervisor", "instrutor", "analista_conteudo")],
    createMiddlewares: [authRequired, authorizeRoles("coordenador", "supervisor", "instrutor", "analista_conteudo")],
    updateMiddlewares: [authRequired, authorizeRoles("coordenador", "supervisor", "instrutor", "analista_conteudo")],
    deleteMiddlewares: [authRequired, authorizeRoles("coordenador", "supervisor")],
    auditoria: {
      entidade: "avaliacao",
      resumoCriar: (dados) => `Lançou avaliação "${dados.titulo || "?"}" para "${dados.treinando_nome || "?"}"`,
      resumoEditar: (antes, depois) => {
        const mudouNota =
          ("nota_prova" in depois && String(depois.nota_prova) !== String(antes?.nota_prova)) ||
          ("nota_qualidade" in depois && String(depois.nota_qualidade) !== String(antes?.nota_qualidade));
        const alvo = antes?.treinando_nome || `#${antes?.id}`;
        return mudouNota
          ? `Corrigiu/alterou a nota da avaliação "${antes?.titulo || "?"}" de "${alvo}"`
          : `Editou a avaliação "${antes?.titulo || "?"}" de "${alvo}"`;
      },
      resumoExcluir: (antes) => `Excluiu a avaliação "${antes?.titulo || "?"}" de "${antes?.treinando_nome || "?"}"`,
    },
  })
);

app.get(
  "/api/frequencia-individual",
  authRequired,
  // Pacote Superintendente (24/09/2026): adicionado "superintendente" — ela
  // clica numa turma a partir do Dashboard (que já é cross-tenant pra ela) e
  // esta rota, sem essa liberação, respondia 403 para turmas de outro
  // tenant. Ver tenantScopeFor em frequenciaIndividualController.js para o
  // isolamento de dados correspondente.
  authorizeRoles("coordenador", "supervisor", "instrutor", "analista_conteudo", "superintendente", "treinando"),
  getFrequenciaIndividual
);

// "Meu histórico" do treinando: as notas das avaliações dele. /api/avaliacoes
// (CRUD) é só da equipe; aqui o servidor devolve apenas as linhas da própria
// pessoa (pelo nome da conta, dentro da empresa).
app.get("/api/minhas-avaliacoes", authRequired, async (req, res) => {
  try {
    const nome = String(req.user?.nome || "").trim();
    if (!nome) return res.json([]);
    const empresaId = req.empresaId ?? null;
    const turmaFiltro = Number(req.query?.treinamento_id);
    const filtrarTurma = Number.isInteger(turmaFiltro) && turmaFiltro > 0;
    const [rows] = await pool.query(
      `SELECT id, treinamento_id, titulo, nota_nps, nota_qualidade, nota_prova, treinando_nome
         FROM avaliacoes
        WHERE LOWER(TRIM(treinando_nome)) = LOWER(TRIM(?))
          ${empresaId ? "AND empresa_id = ?" : ""}
          ${filtrarTurma ? "AND treinamento_id = ?" : ""}
        ORDER BY id DESC`,
      [nome, ...(empresaId ? [empresaId] : []), ...(filtrarTurma ? [turmaFiltro] : [])]
    );
    return res.json(rows);
  } catch (error) {
    console.error("[minhas-avaliacoes]", error.message);
    return res.status(500).json({ ok: false, message: "Erro ao buscar avaliações" });
  }
});

app.get(
  "/api/avaliacoes-treinandos",
  authRequired,
  authorizeRoles("coordenador", "supervisor", "instrutor", "analista_conteudo", "treinando"),
  listAvaliacoesTreinandos
);

app.get(
  "/api/nps-disponivel",
  authRequired,
  authorizeRoles("coordenador", "supervisor", "instrutor", "treinando"),
  listNpsDisponivel
);

app.post(
  "/api/avaliacoes-treinandos",
  authRequired,
  authorizeRoles("coordenador", "supervisor", "instrutor", "treinando"),
  createAvaliacaoTreinando
);

app.get(
  "/api/materiais-avaliativos",
  authRequired,
  authorizeRoles("coordenador", "supervisor", "instrutor", "analista_conteudo"),
  listMateriaisAvaliativos
);

// Usada pela página do treinando (/responder-avaliacao). Antes o treinando
// batia direto em /api/materiais-avaliativos (403, role não autorizada) e a
// página ficava com a lista de provas sempre vazia — bug real, não só visual.
app.get(
  "/api/materiais-avaliativos-disponiveis",
  authRequired,
  authorizeRoles("coordenador", "supervisor", "instrutor", "treinando"),
  listMateriaisAvaliativosDisponiveis
);

app.post(
  "/api/materiais-avaliativos",
  authRequired,
  authorizeRoles("coordenador", "supervisor", "instrutor", "analista_conteudo"),
  createMaterialAvaliativo
);

app.put(
  "/api/materiais-avaliativos/:id",
  authRequired,
  authorizeRoles("coordenador", "supervisor", "instrutor", "analista_conteudo"),
  updateMaterialAvaliativo
);

app.delete(
  "/api/materiais-avaliativos/:id",
  authRequired,
  authorizeRoles("coordenador", "supervisor"),
  deleteMaterialAvaliativo
);

app.get(
  "/api/respostas-avaliativas",
  authRequired,
  authorizeRoles("coordenador", "supervisor", "instrutor", "treinando"),
  listRespostasAvaliativas
);

app.post(
  "/api/respostas-avaliativas",
  authRequired,
  authorizeRoles("coordenador", "supervisor", "instrutor", "treinando"),
  createRespostaAvaliativa
);

app.put(
  "/api/respostas-avaliativas/:id",
  authRequired,
  authorizeRoles("coordenador", "supervisor", "instrutor"),
  updateRespostaAvaliativa
);

app.delete(
  "/api/respostas-avaliativas/:id",
  authRequired,
  authorizeRoles("coordenador", "supervisor"),
  deleteRespostaAvaliativa
);

// FIX 2 + 3: rotas explícitas da biblioteca usando o controller dedicado.
// Resolve o upload (que era 404) e os campos categoria/publico/status
// que o createCrudRouter anterior ignorava silenciosamente.
app.get(
  "/api/biblioteca",
  authRequired,
  authorizeRoles("coordenador", "supervisor", "instrutor", "treinando"),
  listBiblioteca
);

app.get(
  "/api/biblioteca/:id/arquivo-url",
  authRequired,
  authorizeRoles("coordenador", "supervisor", "instrutor", "treinando"),
  arquivoUrlBiblioteca
);

app.post(
  "/api/biblioteca",
  authRequired,
  authorizeRoles("coordenador", "supervisor"),
  createBiblioteca
);

app.put(
  "/api/biblioteca/:id",
  authRequired,
  authorizeRoles("coordenador", "supervisor"),
  updateBiblioteca
);

app.delete(
  "/api/biblioteca/:id",
  authRequired,
  authorizeRoles("coordenador"),
  deleteBiblioteca
);

app.post(
  "/api/biblioteca/upload",
  authRequired,
  authorizeRoles("coordenador", "supervisor"),
  (req, res, next) => {
    uploadBiblioteca.single("arquivo")(req, res, (err) => {
      if (err) {
        const tamanho = err.code === "LIMIT_FILE_SIZE";
        return res.status(400).json({
          ok: false,
          message: tamanho ? "Arquivo maior que o limite permitido (25MB)." : (err.message || "Falha no upload do arquivo"),
        });
      }
      return next();
    });
  },
  uploadBibliotecaArquivo
);

// Sprint 3: Trilhas relacionais — rotas dedicadas (substituem entityCrud)
// Etapas agora são registros em trilha_etapas, não mais JSON em trilhas_aprendizagem.etapas
//
// Módulo Metodologia e Desenvolvimento (16/09/2026): Trilhas saiu do escopo
// de Treinamento e virou, junto com o Mapa de Desenvolvimento, um módulo à
// parte — "módulo fica só pra gestão" (Ramon): treinando e instrutor
// perderam o acesso (inclusive a marcar etapa concluída/ver progresso), e
// coordenador/supervisor só acessam através do novo perfil dedicado
// "metodologia" (mesmo padrão do R&S — perfil próprio, não reaproveita os
// perfis de Treinamento).
app.get(
  "/api/trilhas",
  authRequired,
  authorizeRoles("metodologia"),
  listTrilhas
);
// Precisa vir ANTES de "/api/trilhas/:id" — senão "progresso" seria
// interpretado como o :id.
app.get(
  "/api/trilhas/progresso",
  authRequired,
  authorizeRoles("metodologia"),
  getProgressoBulk
);
app.get(
  "/api/trilhas/:id",
  authRequired,
  authorizeRoles("metodologia"),
  getTrilha
);
app.post(
  "/api/trilhas",
  authRequired,
  authorizeRoles("metodologia"),
  createTrilha
);
app.put(
  "/api/trilhas/:id",
  authRequired,
  authorizeRoles("metodologia"),
  updateTrilha
);
app.delete(
  "/api/trilhas/:id",
  authRequired,
  authorizeRoles("metodologia"),
  deleteTrilha
);
app.get(
  "/api/trilhas/:id/progresso",
  authRequired,
  authorizeRoles("metodologia"),
  getProgresso
);
app.get(
  "/api/trilhas/:id/progresso/exportar",
  authRequired,
  authorizeRoles("metodologia"),
  exportarProgresso
);
app.post(
  "/api/trilhas/:id/etapas/:etapaId/concluir",
  authRequired,
  authorizeRoles("metodologia"),
  marcarEtapaConcluida
);

// /api/zerar-dashboard (TRUNCATE de toda a base) removida em 26/11/2026, por decisão do Ramon (revisão geral):
// nenhuma tela a chamava e, se um token de super_admin vazasse, bastava um POST para apagar tudo (inclusive usuários).
// Se algum dia for preciso zerar a base, use o script de linha de comando `npm run db:zero` (exige --confirmo e acesso ao servidor).

// /api/importar-dashboard (importação antiga do Excel do Dashboard) removida em 19/10/2026,
// por decisão do Ramon: estava quebrada e sem uso. A importação de notas por planilha/prova em papel a substitui.

// Certificado da Oficina de Talentos — o treinando baixa SÓ o dele (ver
// meusCertificados). Registrado antes de qualquer rota /api/certificados/:x.
app.get(
  "/api/certificados/oficina/meus",
  authRequired,
  authorizeRoles("treinando", "coordenador", "supervisor", "instrutor"),
  require("../controllers/oficinaCertificadosController").meusCertificados
);

// Sprint 3: Certificados
app.get(
  "/api/certificados",
  authRequired,
  authorizeRoles("coordenador", "supervisor", "instrutor", "treinando"),
  listCertificados
);
app.get(
  "/api/certificados/verificar",
  authRequired,
  authorizeRoles("coordenador", "supervisor", "instrutor", "treinando"),
  verificarCertificado
);
// Preview: calcula frequência/nota sem gravar, para o coordenador conferir
// antes de emitir de fato.
app.get(
  "/api/certificados/preview",
  authRequired,
  authorizeRoles("coordenador", "supervisor", "instrutor", "treinando"),
  previewCertificado
);
app.post(
  "/api/certificados/emitir",
  authRequired,
  authorizeRoles("coordenador", "supervisor", "instrutor", "treinando"),
  emitirCertificado
);

// Sprint 3: Minhas Turmas — self-service do treinando
// Retorna treinamentos em que o usuário logado está inscrito (match por email)
app.get(
  "/api/minhas-turmas",
  authRequired,
  authorizeRoles("coordenador", "supervisor", "instrutor", "treinando"),
  async (req, res) => {
    try {
      const userEmail = req.user?.email;
      const userName  = req.user?.nome;
      const perfil    = String(req.user?.perfil || "").toLowerCase().trim();
      const empresaId = req.empresaId ?? null;

      let rows;

      if (["coordenador", "supervisor"].includes(perfil)) {
        // Gestores veem todas as turmas do tenant
        const tenantWhere = empresaId ? "WHERE t.empresa_id = ?" : "";
        const params = empresaId ? [empresaId] : [];
        [rows] = await pool.query(
          `SELECT t.*, COUNT(tp.id) AS total_participantes
           FROM treinamentos t
           LEFT JOIN treinamento_participantes tp ON tp.treinamento_id = t.id AND tp.desistencia_em IS NULL
           ${tenantWhere}
           GROUP BY t.id
           ORDER BY t.id DESC`,
          params
        );
      } else {
        // Instrutores: turmas onde são instrutores
        // Treinandos: turmas onde estão inscritos como participantes
        if (perfil === "instrutor") {
          [rows] = await pool.query(
            `SELECT t.*, COUNT(tp.id) AS total_participantes
             FROM treinamentos t
             LEFT JOIN treinamento_participantes tp ON tp.treinamento_id = t.id AND tp.desistencia_em IS NULL
             WHERE ${condicaoInstrutor("t")}
               ${empresaId ? "AND t.empresa_id = ?" : ""}
             GROUP BY t.id
             ORDER BY t.id DESC`,
            empresaId
              ? [String(userName || "").trim().toLowerCase(), String(userName || "").trim().toLowerCase(), empresaId]
              : [String(userName || "").trim().toLowerCase(), String(userName || "").trim().toLowerCase()]
          );
        } else {
          // Treinando: por nome — treinamento_participantes não tem coluna
          // de e-mail (nem nunca teve: a query anterior referenciava
          // "tp.email" e "tp.status", nenhuma das duas existente no schema
          // real — DESCRIBE treinamento_participantes só tem
          // "status_presenca" — o que fazia essa rota quebrar com 500 pra
          // QUALQUER treinando que a acessasse. Corrigido junto da Fase 3
          // ao testar "Minhas Turmas"/"Minhas Conquistas" ponta a ponta.
          [rows] = await pool.query(
            `SELECT DISTINCT t.*, tp.status_presenca AS status_participante
             FROM treinamentos t
             JOIN treinamento_participantes tp ON tp.treinamento_id = t.id
             WHERE LOWER(tp.nome) = LOWER(?)
             ${empresaId ? "AND t.empresa_id = ?" : ""}
             ORDER BY t.id DESC`,
            empresaId ? [userName, empresaId] : [userName]
          );
        }
      }

      return res.json(rows || []);
    } catch (error) {
      console.error("[minhas-turmas]", error.message);
      return res.status(500).json({ ok: false, message: "Erro ao buscar turmas"});
    }
  }
);
}

module.exports = { registrar };
