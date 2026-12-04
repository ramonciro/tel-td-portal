/**
 * instrutoresRoutes.js — Cadastro de instrutores e desempenho do instrutor (scorecard).
 * Movido de src/index.js em 04/12/2026 (Pacote 18), sem alterar as rotas nem a ordem de registro.
 */
const { authRequired, authorizeRoles } = require("../middlewares/auth");
const instrutoresCtrl = require("../controllers/instrutoresController");
const {
  getDesempenho: getDesempenhoInstrutor,
  getDesempenhoExportar,
  getResumoExecutivo: getResumoExecutivoDesempenho,
} = require("../controllers/desempenhoInstrutorController");

function registrar({ app }) {
  // Cadastro de instrutores (14/10/2026) — ver controllers/instrutoresController.js.
  // Leitura: coordenador, supervisor, superintendente. Escrita: coordenador e
  // superintendente. /opcoes (lista de ativos para os formulários) é aberta aos
  // perfis que montam turma/cronograma.
  app.get("/api/instrutores/opcoes", authRequired,
    authorizeRoles("coordenador", "supervisor", "instrutor", "assistente_treinamento", "analista_conteudo", "superintendente"),
    instrutoresCtrl.opcoes);
  app.get("/api/instrutores/a-classificar", authRequired,
    authorizeRoles("coordenador", "supervisor", "superintendente"), instrutoresCtrl.aClassificar);
  app.get("/api/instrutores", authRequired,
    authorizeRoles("coordenador", "supervisor", "superintendente"), instrutoresCtrl.listar);
  app.post("/api/instrutores/classificar", authRequired,
    authorizeRoles("coordenador", "superintendente"), instrutoresCtrl.classificar);
  app.post("/api/instrutores/cadastrar-todos", authRequired,
    authorizeRoles("coordenador", "superintendente"), instrutoresCtrl.cadastrarTodos);
  app.delete("/api/instrutores/apelidos/:id", authRequired,
    authorizeRoles("coordenador", "superintendente"), instrutoresCtrl.removerApelido);
  app.post("/api/instrutores", authRequired,
    authorizeRoles("coordenador", "superintendente"), instrutoresCtrl.criar);
  app.put("/api/instrutores/:id", authRequired,
    authorizeRoles("coordenador", "superintendente"), instrutoresCtrl.atualizar);

  // Scorecard de instrutor (CH + frequência + avaliação + NPS, mensal/
  // trimestral) — item 2 da visão de universidade corporativa (ver
  // claude/visao-plataforma-educativa-instrutor-2026-09.md no projeto).
  // Coordenador/supervisor/superintendente veem qualquer instrutor (ou todos);
  // o próprio instrutor também acessa, mas só o próprio scorecard — o
  // controller ignora um ?instrutor= diferente do usuário logado nesse caso,
  // mesmo padrão de auto-escopo já usado para o perfil treinando em
  // avaliacoesTreinandosController.
  app.get(
    "/api/desempenho-instrutor",
    authRequired,
    authorizeRoles("coordenador", "supervisor", "superintendente", "instrutor"),
    getDesempenhoInstrutor
  );
  app.get(
    "/api/desempenho-instrutor/exportar",
    authRequired,
    authorizeRoles("coordenador", "supervisor", "superintendente", "instrutor"),
    getDesempenhoExportar
  );

  // Resumo executivo do mês corrente (time todo) — item 5: plugar no bloco
  // executivo do Dashboard ("Oceano"), do mesmo jeito que a Capacidade já faz
  // com /capacidade/alertas. Só quem acessa o Dashboard (coordenador/
  // supervisor) e superintendente — não faz sentido pro perfil instrutor,
  // que já tem a própria leitura em "Meu Desempenho".
  app.get(
    "/api/desempenho-instrutor/resumo-executivo",
    authRequired,
    authorizeRoles("coordenador", "supervisor", "superintendente"),
    getResumoExecutivoDesempenho
  );
}

module.exports = { registrar };
