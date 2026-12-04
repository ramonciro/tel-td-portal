/**
 * conteudoRoutes.js — Produção de conteúdo (pedidos dos analistas, #TBT, séries, indicadores).
 * Movido de src/index.js em 04/12/2026 (Pacote 18), sem alterar as rotas nem a ordem de registro.
 */
const { authRequired, authorizeRoles } = require("../middlewares/auth");
const conteudoCtrl = require("../controllers/conteudoController");
const conteudoIndCtrl = require("../controllers/conteudoIndicadoresController");
const conteudoTbtCtrl = require("../controllers/conteudoTbtController");

function registrar({ app }) {
  // Produção de conteúdo (22/10/2026, pedido do Ramon) — pedidos de material dos
  // analistas de conteúdo, com Iniciar/Concluir e validação por cliente ou
  // coordenação. Ver controllers/conteudoController.js. O analista vê tudo e só
  // edita os próprios pedidos (checado no controller); superintendente só lê.
  const CONTEUDO_LER = ["coordenador", "supervisor", "assistente_treinamento", "analista_conteudo", "superintendente"];
  const CONTEUDO_ESCREVER = ["coordenador", "supervisor", "assistente_treinamento", "analista_conteudo"];
  const CONTEUDO_GESTAO = ["coordenador", "supervisor", "assistente_treinamento"];
  app.get("/api/conteudo/resumo", authRequired, authorizeRoles(...CONTEUDO_LER), conteudoCtrl.resumo);
  // Pacote 2 (23/10/2026): indicadores e Excel. O analista vê a equipe somada e só a própria linha.
  app.get("/api/conteudo/indicadores", authRequired, authorizeRoles(...CONTEUDO_LER), conteudoIndCtrl.indicadores);
  app.get("/api/conteudo/exportar", authRequired, authorizeRoles("coordenador", "supervisor", "assistente_treinamento", "superintendente"), conteudoIndCtrl.exportar);
  // Pacote 3 (23/10/2026): #TBT e séries. A turma realizada é o gatilho do material.
  app.get("/api/conteudo/tbt/pendentes", authRequired, authorizeRoles(...CONTEUDO_LER), conteudoTbtCtrl.pendentes);
  app.get("/api/conteudo/tbt/dispensadas", authRequired, authorizeRoles(...CONTEUDO_LER), conteudoTbtCtrl.listarDispensadas);
  app.post("/api/conteudo/tbt/:id/dispensar", authRequired, authorizeRoles(...CONTEUDO_ESCREVER), conteudoTbtCtrl.dispensar);
  app.delete("/api/conteudo/tbt/:id/dispensar", authRequired, authorizeRoles(...CONTEUDO_ESCREVER), conteudoTbtCtrl.desfazerDispensa);
  app.get("/api/conteudo/turmas", authRequired, authorizeRoles(...CONTEUDO_ESCREVER), conteudoTbtCtrl.buscarTurmas);
  app.get("/api/conteudo/turmas/:id/pedidos", authRequired, authorizeRoles(...CONTEUDO_LER, "instrutor"), conteudoTbtCtrl.pedidosDaTurma);
  app.get("/api/conteudo/series", authRequired, authorizeRoles(...CONTEUDO_LER), conteudoTbtCtrl.listarSeries);
  app.post("/api/conteudo/series", authRequired, authorizeRoles("coordenador"), conteudoTbtCtrl.salvarSerie);
  app.put("/api/conteudo/series/:id", authRequired, authorizeRoles("coordenador"), conteudoTbtCtrl.salvarSerie);
  app.get("/api/conteudo/tipos", authRequired, authorizeRoles(...CONTEUDO_LER), conteudoCtrl.listarTipos);
  app.post("/api/conteudo/tipos", authRequired, authorizeRoles("coordenador"), conteudoCtrl.salvarTipo);
  app.put("/api/conteudo/tipos/:id", authRequired, authorizeRoles("coordenador"), conteudoCtrl.salvarTipo);
  app.get("/api/conteudo/analistas", authRequired, authorizeRoles(...CONTEUDO_LER), conteudoCtrl.listarAnalistas);
  app.get("/api/conteudo/clientes", authRequired, authorizeRoles(...CONTEUDO_LER), conteudoCtrl.listarClientes);
  app.get("/api/conteudo/expediente", authRequired, authorizeRoles(...CONTEUDO_LER), conteudoCtrl.lerExpediente);
  app.put("/api/conteudo/expediente", authRequired, authorizeRoles("coordenador"), conteudoCtrl.salvarExpediente);
  app.post("/api/conteudo/importar-historico", authRequired, authorizeRoles("coordenador"), conteudoCtrl.importarHistorico);
  app.get("/api/conteudo/pedidos", authRequired, authorizeRoles(...CONTEUDO_LER), conteudoCtrl.listarPedidos);
  app.post("/api/conteudo/pedidos", authRequired, authorizeRoles(...CONTEUDO_ESCREVER), conteudoCtrl.criarPedido);
  app.get("/api/conteudo/pedidos/:id", authRequired, authorizeRoles(...CONTEUDO_LER), conteudoCtrl.detalharPedido);
  app.put("/api/conteudo/pedidos/:id", authRequired, authorizeRoles(...CONTEUDO_ESCREVER), conteudoCtrl.atualizarPedido);
  app.delete("/api/conteudo/pedidos/:id", authRequired, authorizeRoles("coordenador", "analista_conteudo"), conteudoCtrl.excluirPedido);
  app.post("/api/conteudo/pedidos/:id/acao", authRequired, authorizeRoles(...CONTEUDO_ESCREVER), conteudoCtrl.executarAcao);
  app.put("/api/conteudo/pedidos/:id/revisao", authRequired, authorizeRoles(...CONTEUDO_GESTAO), conteudoCtrl.definirRevisao);
  app.put("/api/conteudo/etapas/:id", authRequired, authorizeRoles(...CONTEUDO_GESTAO), conteudoCtrl.corrigirEtapa);
}

module.exports = { registrar };
