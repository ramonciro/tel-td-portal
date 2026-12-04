/**
 * rhRoutes.js — rotas do módulo RH (clima, Canguru, turnover e onboarding) (03/12/2026).
 * Movido do index.js SEM alterar nenhuma rota: mesmos caminhos, mesmos middlewares, mesma ordem de registro
 * (conferido por tests/rotas-inventario.test.js). O index.js chama registrar({ app, ... }) no mesmo ponto onde
 * estavam as rotas.
 */
const { authRequired, authorizeRoles } = require("../middlewares/auth");

// Módulo RH (Pacote 1, 12/11/2026): perfis próprios (coordenador_rh, analista_rh, gestor_rh). Ver controllers/rh*.js.
const rhClima = require("../controllers/rhClimaController");
const rhCanguru = require("../controllers/rhCangaruController");
const rhPlanos = require("../controllers/rhPlanosController");
const rhCliente = require("../controllers/rhClienteController");
const rhRetencao = require("../controllers/rhRetencaoController");
const rhOnboarding = require("../controllers/rhOnboardingController");


function registrar({ app, upload, comUploadTratado }) {
  // ── Módulo RH (Pacote 1 e 2, 12/11/2026) ─────────────────────────────
  // coordenador_rh: tudo | analista_rh: importa e lê | gestor_rh: só leitura (sem recorte por coordenação nem relatório "RH interno").
  // O super_admin passa no authorizeRoles mas é barrado dentro dos controllers (lib/rhBase.contexto): o módulo não tem visão cross-tenant.
  const RH_TODOS = ["coordenador_rh", "analista_rh", "gestor_rh"];
  const RH_OPERA = ["coordenador_rh", "analista_rh"];
  const RH_COORD = ["coordenador_rh"];
  app.get   ("/api/rh/painel",                        authRequired, authorizeRoles(...RH_TODOS), rhClima.painel);
  app.get   ("/api/rh/clima/ciclos",                  authRequired, authorizeRoles(...RH_TODOS), rhClima.listar);
  app.post  ("/api/rh/clima/importar",                authRequired, authorizeRoles(...RH_OPERA), comUploadTratado(upload.single("arquivo")), rhClima.importar);
  app.get   ("/api/rh/clima/liberacoes",               authRequired, authorizeRoles(...RH_OPERA), rhCliente.listarLiberacoes);
  app.post  ("/api/rh/clima/liberacoes",               authRequired, authorizeRoles(...RH_COORD), rhCliente.liberar);
  app.delete("/api/rh/clima/liberacoes/:id",           authRequired, authorizeRoles(...RH_COORD), rhCliente.revogar);
  app.get   ("/api/rh/clientes",                       authRequired, authorizeRoles(...RH_OPERA), rhCliente.clientesConhecidos);
  app.get   ("/api/rh/canguru/liberacoes",              authRequired, authorizeRoles(...RH_OPERA), rhCliente.canguruListarLiberacoes);
  app.post  ("/api/rh/canguru/liberacoes",              authRequired, authorizeRoles(...RH_COORD), rhCliente.canguruLiberar);
  app.delete("/api/rh/canguru/liberacoes/:id",          authRequired, authorizeRoles(...RH_COORD), rhCliente.canguruRevogar);
  // Portal do cliente (perfil cliente_rh): só leitura. A trava de "negar por padrão" para esse perfil está em middlewares/auth.js.
  app.get   ("/api/rh/cliente/eu",                     authRequired, authorizeRoles("cliente_rh"), rhCliente.eu);
  app.get   ("/api/rh/cliente/ciclos",                 authRequired, authorizeRoles("cliente_rh"), rhCliente.meusCiclos);
  app.get   ("/api/rh/cliente/ciclos/:id/relatorio",   authRequired, authorizeRoles("cliente_rh"), rhCliente.relatorio);
  app.get   ("/api/rh/cliente/ciclos/:id/exportar",    authRequired, authorizeRoles("cliente_rh"), rhCliente.exportar);
  app.get   ("/api/rh/cliente/ciclos/:id/planos",      authRequired, authorizeRoles("cliente_rh"), rhCliente.planos);
  app.get   ("/api/rh/cliente/comparativo",            authRequired, authorizeRoles("cliente_rh"), rhCliente.comparativoClima);
  app.get   ("/api/rh/cliente/comparativo/exportar",   authRequired, authorizeRoles("cliente_rh"), rhCliente.comparativoClimaExportar);
  app.get   ("/api/rh/cliente/canguru",                authRequired, authorizeRoles("cliente_rh"), rhCliente.canguruInfo);
  app.get   ("/api/rh/cliente/canguru/relatorio",      authRequired, authorizeRoles("cliente_rh"), rhCliente.canguruRelatorio);
  app.get   ("/api/rh/cliente/canguru/exportar",       authRequired, authorizeRoles("cliente_rh"), rhCliente.canguruExportar);
  app.get   ("/api/rh/cliente/canguru/comparativo",    authRequired, authorizeRoles("cliente_rh"), rhCliente.canguruComparativo);
  app.get   ("/api/rh/clima/comparativo",              authRequired, authorizeRoles(...RH_TODOS), rhClima.comparativo);
  app.get   ("/api/rh/clima/comparativo/exportar",     authRequired, authorizeRoles(...RH_TODOS), rhClima.exportarComparativo);
  app.get   ("/api/rh/clima/ciclos/:id",              authRequired, authorizeRoles(...RH_TODOS), rhClima.resultado);
  app.get   ("/api/rh/clima/ciclos/:id/recortes",     authRequired, authorizeRoles(...RH_TODOS), rhClima.recortes);
  app.get   ("/api/rh/clima/ciclos/:id/relatorio",    authRequired, authorizeRoles(...RH_TODOS), rhClima.relatorio);
  app.get   ("/api/rh/clima/ciclos/:id/exportar",     authRequired, authorizeRoles(...RH_TODOS), rhClima.exportar);
  app.delete("/api/rh/clima/ciclos/:id",              authRequired, authorizeRoles(...RH_COORD), rhClima.excluir);
  app.get   ("/api/rh/config",                        authRequired, authorizeRoles(...RH_TODOS), rhClima.obterConfig);
  app.put   ("/api/rh/config/limites",                authRequired, authorizeRoles(...RH_COORD), rhClima.salvarLimites);
  app.post  ("/api/rh/config/temas",                  authRequired, authorizeRoles(...RH_COORD), rhClima.criarTema);
  app.put   ("/api/rh/config/temas/:id",              authRequired, authorizeRoles(...RH_COORD), rhClima.editarTema);
  app.put   ("/api/rh/config/afirmacoes/:numero",     authRequired, authorizeRoles(...RH_COORD), rhClima.ligarAfirmacao);
  // ── Projeto Canguru (Pacotes 3 e 4, 12/11/2026) ──
  // Dado individual (acompanhamento, ficha, fila, pontos) só para coordenador_rh e analista_rh; gestor_rh vê o resultado agregado.
  app.post  ("/api/rh/canguru/importar",              authRequired, authorizeRoles(...RH_OPERA), comUploadTratado(upload.array("arquivos", 6)), rhCanguru.importar);
  app.post  ("/api/rh/canguru/importar-supervisor",    authRequired, authorizeRoles(...RH_OPERA), comUploadTratado(upload.array("arquivos", 6)), rhCanguru.importarSupervisor);
  app.post  ("/api/rh/canguru/admissoes",              authRequired, authorizeRoles(...RH_OPERA), comUploadTratado(upload.array("arquivos", 1)), rhCanguru.importarAdmissoes);
  app.get   ("/api/rh/canguru/admissoes/modelo",       authRequired, authorizeRoles(...RH_OPERA), rhCanguru.modeloAdmissoes);
  app.get   ("/api/rh/canguru/importacoes",              authRequired, authorizeRoles(...RH_OPERA), rhCanguru.importacoes);
  app.post  ("/api/rh/canguru/importacoes/anteriores/excluir", authRequired, authorizeRoles(...RH_COORD), rhCanguru.excluirImportacaoAnterior);
  app.post  ("/api/rh/canguru/importacoes/:id/desfazer", authRequired, authorizeRoles(...RH_COORD), rhCanguru.desfazerImportacao);
  app.get   ("/api/rh/canguru/admissoes/novatos",      authRequired, authorizeRoles(...RH_OPERA), rhCanguru.novatosAdmissao);
  app.get   ("/api/rh/planos",                         authRequired, authorizeRoles(...RH_TODOS), rhPlanos.listar);
  app.get   ("/api/rh/planos/sugestoes",               authRequired, authorizeRoles(...RH_OPERA), rhPlanos.sugestoes);
  app.get   ("/api/rh/planos/exportar",                authRequired, authorizeRoles(...RH_TODOS), rhPlanos.exportar);
  app.get   ("/api/rh/planos/:id",                     authRequired, authorizeRoles(...RH_TODOS), rhPlanos.obter);
  app.post  ("/api/rh/planos",                         authRequired, authorizeRoles(...RH_OPERA), rhPlanos.criar);
  app.put   ("/api/rh/planos/:id",                     authRequired, authorizeRoles(...RH_OPERA), rhPlanos.atualizar);
  app.post  ("/api/rh/planos/:id/notas",               authRequired, authorizeRoles(...RH_OPERA), rhPlanos.anotar);
  app.get   ("/api/rh/canguru/acompanhamento",        authRequired, authorizeRoles(...RH_OPERA), rhCanguru.acompanhamento);
  app.get   ("/api/rh/canguru/novatos/:id",           authRequired, authorizeRoles(...RH_OPERA), rhCanguru.ficha);
  app.put   ("/api/rh/canguru/novatos/:id/admissao",  authRequired, authorizeRoles(...RH_OPERA), rhCanguru.admissao);
  app.get   ("/api/rh/canguru/atencao",               authRequired, authorizeRoles(...RH_OPERA), rhCanguru.atencao);
  app.get   ("/api/rh/canguru/pontos",                authRequired, authorizeRoles(...RH_OPERA), rhCanguru.pontos);
  app.post  ("/api/rh/canguru/pontos",                authRequired, authorizeRoles(...RH_OPERA), rhCanguru.abrirPonto);
  app.put   ("/api/rh/canguru/pontos/:id",            authRequired, authorizeRoles(...RH_OPERA), rhCanguru.atualizarPonto);
  app.get   ("/api/rh/canguru/config",                authRequired, authorizeRoles(...RH_TODOS), rhCanguru.obterConfig);
  app.put   ("/api/rh/canguru/config",                authRequired, authorizeRoles(...RH_COORD), rhCanguru.salvarConfig);
  app.get   ("/api/rh/canguru/resultado",             authRequired, authorizeRoles(...RH_TODOS), rhCanguru.resultado);
  app.get   ("/api/rh/canguru/comparativo",           authRequired, authorizeRoles(...RH_TODOS), rhCanguru.comparativo);
  app.get   ("/api/rh/canguru/comparativo/exportar",  authRequired, authorizeRoles(...RH_TODOS), rhCanguru.exportarComparativo);
  app.get   ("/api/rh/canguru/relatorio",             authRequired, authorizeRoles(...RH_TODOS), rhCanguru.relatorio);
  app.get   ("/api/rh/canguru/exportar",              authRequired, authorizeRoles(...RH_TODOS), rhCanguru.exportar);
  // ── Turnover, pesquisa de desligamento e onboarding (Pacote 8, 13/11/2026) ──
  // Importação, lista nominal e marcação só para coordenador_rh e analista_rh; gestor_rh vê o agregado; cliente_rh não entra (guard de lib/clienteRh.js).
  app.get   ("/api/rh/turnover",                       authRequired, authorizeRoles(...RH_TODOS), rhRetencao.turnover);
  app.get   ("/api/rh/turnover/opcoes",                authRequired, authorizeRoles(...RH_TODOS), rhRetencao.opcoesTurnover);
  app.get   ("/api/rh/turnover/exportar",              authRequired, authorizeRoles(...RH_TODOS), rhRetencao.exportarTurnover);
  app.get   ("/api/rh/turnover/lista",                 authRequired, authorizeRoles(...RH_OPERA), rhRetencao.lista);
  app.get   ("/api/rh/turnover/modelo",                authRequired, authorizeRoles(...RH_OPERA), rhRetencao.modelo);
  app.post  ("/api/rh/turnover/desligamentos/importar", authRequired, authorizeRoles(...RH_OPERA), comUploadTratado(upload.array("arquivos", 1)), rhRetencao.importarDesligamentos);
  app.post  ("/api/rh/turnover/quadro/importar",       authRequired, authorizeRoles(...RH_OPERA), comUploadTratado(upload.array("arquivos", 1)), rhRetencao.importarQuadro);
  app.delete("/api/rh/turnover/desligamentos/:id",     authRequired, authorizeRoles(...RH_COORD), rhRetencao.remover);
  app.get   ("/api/rh/desligamento",                   authRequired, authorizeRoles(...RH_TODOS), rhRetencao.pesquisa);
  app.get   ("/api/rh/desligamento/exportar",          authRequired, authorizeRoles(...RH_TODOS), rhRetencao.exportarPesquisa);
  app.post  ("/api/rh/desligamento/importar",          authRequired, authorizeRoles(...RH_OPERA), comUploadTratado(upload.array("arquivos", 1)), rhRetencao.importarPesquisa);
  app.get   ("/api/rh/onboarding",                     authRequired, authorizeRoles(...RH_TODOS), rhOnboarding.painel);
  app.get   ("/api/rh/onboarding/opcoes",              authRequired, authorizeRoles(...RH_TODOS), rhOnboarding.opcoes);
  app.get   ("/api/rh/onboarding/exportar",            authRequired, authorizeRoles(...RH_TODOS), rhOnboarding.exportar);
  app.get   ("/api/rh/onboarding/etapas",              authRequired, authorizeRoles(...RH_TODOS), rhOnboarding.etapas);
  app.post  ("/api/rh/onboarding/etapas",              authRequired, authorizeRoles(...RH_COORD), rhOnboarding.criarEtapa);
  app.put   ("/api/rh/onboarding/etapas/:id",          authRequired, authorizeRoles(...RH_COORD), rhOnboarding.atualizarEtapa);
  app.post  ("/api/rh/onboarding/marcar",              authRequired, authorizeRoles(...RH_OPERA), rhOnboarding.marcar);
}

module.exports = { registrar };
