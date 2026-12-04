/**
 * rsRoutes.js — rotas do módulo R&S (Recrutamento & Seleção) (03/12/2026).
 * Movido do index.js SEM alterar nenhuma rota: mesmos caminhos, mesmos middlewares, mesma ordem de registro
 * (conferido por tests/rotas-inventario.test.js). O index.js chama registrar({ app, ... }) no mesmo ponto onde
 * estavam as rotas.
 */
const { authRequired, authorizeRoles } = require("../middlewares/auth");

// ── Módulo R&S — import do controller ──────────────────────────────────────
const {
  listar:           listarRPs,
  criar:            criarRP,
  detalhe:          detalheRP,
  editar:           editarRP,
  excluir:          excluirRP,
  listarComentarios: listarComentariosRP,
  criarComentario:   criarComentarioRP,
  excluirComentario: excluirComentarioRP,
  getSites:         getRSSites,
  getProdutos:      getRSProdutos,
  getDashboard:     getRSDashboard,
  getRelatorio:     getRSRelatorio,
  exportar:         exportarRS,
  exportarLista:    exportarListaRPs,
  importarPlanilha: importarRSPlanilha,
  listarConvocacoes: listarConvocacoesRP,
  convocarBerco:     convocarBercoRP,
  estornarConvocacao: estornarConvocacaoRP,
  getClientes:       getRSClientes,
  listarSemCliente:  listarRPsSemCliente,
  vincularClientes:  vincularClientesRPs,
} = require("../controllers/rsController");
const {
  listarSitesGestao: listarRSSitesGestao,
  criarSite:         criarRSSite,
  editarSite:        editarRSSite,
  listarClientesGestao: listarRSClientesGestao,
  criarClienteRS:    criarRSCliente,
  alterarClienteRS:  alterarRSCliente,
  previaPadronizacao: previaRSPadronizacao,
  aplicarPadronizacao: aplicarRSPadronizacao,
  listarLixeira:     listarRSLixeira,
  restaurarRP:       restaurarRSRP,
} = require("../controllers/rsGestaoController");


function registrar({ app, upload, comUploadTratado }) {
  // ── R&S — rotas ─────────────────────────────────────────────────────────────
  // Leitura: coordenador_rs + gestor_rs | Escrita: coordenador_rs apenas
  app.get   ("/api/rs/sites",     authRequired, authorizeRoles("coordenador_rs","gestor_rs"), getRSSites);
  app.get   ("/api/rs/produtos",  authRequired, authorizeRoles("coordenador_rs","gestor_rs"), getRSProdutos);
  // 17/11/2026 — RP ligada ao cliente
  app.get   ("/api/rs/clientes",  authRequired, authorizeRoles("coordenador_rs","gestor_rs"), getRSClientes);
  app.get   ("/api/rs/rps-sem-cliente",        authRequired, authorizeRoles("coordenador_rs","gestor_rs"), listarRPsSemCliente);
  app.post  ("/api/rs/rps-vincular-clientes",  authRequired, authorizeRoles("coordenador_rs"),              vincularClientesRPs);
  app.get   ("/api/rs/dashboard", authRequired, authorizeRoles("coordenador_rs","gestor_rs"), getRSDashboard);
  app.get   ("/api/rs/relatorio", authRequired, authorizeRoles("coordenador_rs","gestor_rs"), getRSRelatorio);
  app.get   ("/api/rs/exportar",  authRequired, authorizeRoles("coordenador_rs","gestor_rs"), exportarRS);
  app.get   ("/api/rs/rps",       authRequired, authorizeRoles("coordenador_rs","gestor_rs"), listarRPs);
  app.post  ("/api/rs/rps",       authRequired, authorizeRoles("coordenador_rs"),              criarRP);
  app.get   ("/api/rs/rps/:id",   authRequired, authorizeRoles("coordenador_rs","gestor_rs"), detalheRP);
  app.put   ("/api/rs/rps/:id",   authRequired, authorizeRoles("coordenador_rs"),              editarRP);
  app.delete("/api/rs/rps/:id",   authRequired, authorizeRoles("coordenador_rs"),              excluirRP);
  // Berço (21/10/2026): convocar quem ficou na reserva, ver o histórico e estornar.
  app.get   ("/api/rs/rps/:id/convocacoes",     authRequired, authorizeRoles("coordenador_rs","gestor_rs"), listarConvocacoesRP);
  app.post  ("/api/rs/rps/:id/convocacoes",     authRequired, authorizeRoles("coordenador_rs"),              convocarBercoRP);
  app.delete("/api/rs/rps/:id/convocacoes/:cid", authRequired, authorizeRoles("coordenador_rs"),             estornarConvocacaoRP);
  // Comentários da RP (19/10/2026): coordenador_rs e gestor_rs leem e comentam.
  app.get   ("/api/rs/rps/:id/comentarios", authRequired, authorizeRoles("coordenador_rs","gestor_rs"), listarComentariosRP);
  app.post  ("/api/rs/rps/:id/comentarios", authRequired, authorizeRoles("coordenador_rs","gestor_rs"), criarComentarioRP);
  app.delete("/api/rs/rps/:id/comentarios/:comentarioId", authRequired, authorizeRoles("coordenador_rs","gestor_rs"), excluirComentarioRP);
  // Exportar a lista de RPs com os filtros da tela (20/10/2026). Caminho próprio para não colidir com /rps/:id.
  app.get   ("/api/rs/rps-exportar", authRequired, authorizeRoles("coordenador_rs","gestor_rs"), exportarListaRPs);
  // Cadastro de sites, padronização de nomes e lixeira (20/10/2026): só coordenador_rs.
  app.get   ("/api/rs/sites-gestao",      authRequired, authorizeRoles("coordenador_rs"), listarRSSitesGestao);
  app.post  ("/api/rs/sites-gestao",      authRequired, authorizeRoles("coordenador_rs"), criarRSSite);
  app.put   ("/api/rs/sites-gestao/:id",  authRequired, authorizeRoles("coordenador_rs"), editarRSSite);
  app.get   ("/api/rs/clientes-gestao",     authRequired, authorizeRoles("coordenador_rs"), listarRSClientesGestao);
  app.post  ("/api/rs/clientes-gestao",     authRequired, authorizeRoles("coordenador_rs"), criarRSCliente);
  app.put   ("/api/rs/clientes-gestao/:id", authRequired, authorizeRoles("coordenador_rs"), alterarRSCliente);
  app.get   ("/api/rs/padronizacao",      authRequired, authorizeRoles("coordenador_rs"), previaRSPadronizacao);
  app.post  ("/api/rs/padronizacao",      authRequired, authorizeRoles("coordenador_rs"), aplicarRSPadronizacao);
  app.get   ("/api/rs/lixeira",           authRequired, authorizeRoles("coordenador_rs"), listarRSLixeira);
  app.post  ("/api/rs/lixeira/:id/restaurar", authRequired, authorizeRoles("coordenador_rs"), restaurarRSRP);
  // Importação de planilha histórica (xlsx do Google Sheets)
  app.post  ("/api/rs/importar",  authRequired, authorizeRoles("coordenador_rs"), comUploadTratado(upload.single("arquivo")), importarRSPlanilha);

}

module.exports = { registrar };
