/**
 * nuspRoutes.js — rotas do módulo Núcleo de Saúde Psicossocial (NUSPSI) (03/12/2026).
 * Movido do index.js SEM alterar nenhuma rota: mesmos caminhos, mesmos middlewares, mesma ordem de registro
 * (conferido por tests/rotas-inventario.test.js). O index.js chama registrar({ app, ... }) no mesmo ponto onde
 * estavam as rotas.
 */
const { authRequired, authorizeRoles } = require("../middlewares/auth");

// Núcleo de Saúde Psicossocial (NUSPSI) — Pacote 1 (06/11/2026): módulo
// independente, mesmo padrão do R&S (perfis próprios). Ver controllers/nusp*.js.
const nusp = require("../controllers/nuspController");
const nuspPainel = require("../controllers/nuspPainelController");
const nuspAcolh = require("../controllers/nuspAcolhimentoController");
const nuspPesq = require("../controllers/nuspPesquisaController");
const nuspDem = require("../controllers/nuspDemandasController");
const nuspRel = require("../controllers/nuspRelatorioController");
const { importarPlanilha: importarPlanilhaNusp } = require("../services/nuspImportService");

function registrar({ app, upload, comUploadTratado }) {
  // ── Núcleo de Saúde Psicossocial (NUSPSI) — rotas ──────────────────────
  // coordenador_nusp: tudo | analista_nusp: lança o que é seu | gestor_nusp: só leitura agregada
  // (diretoria/superintendência). O super_admin passa no authorizeRoles, mas os controllers
  // o barram (lib/nuspBase.contexto): o módulo não tem visão cross-tenant.
  const NUSP_TODOS = ["coordenador_nusp", "analista_nusp", "gestor_nusp"];
  const NUSP_OPERA = ["coordenador_nusp", "analista_nusp"];
  const NUSP_COORD = ["coordenador_nusp"];
  app.get   ("/api/nusp/cadastros",             authRequired, authorizeRoles(...NUSP_TODOS), nusp.obterCadastros);
  app.post  ("/api/nusp/cadastros/:tipo",       authRequired, authorizeRoles(...NUSP_COORD), nusp.criarCadastro);
  app.put   ("/api/nusp/cadastros/:tipo/:id",   authRequired, authorizeRoles(...NUSP_COORD), nusp.editarCadastro);
  app.get   ("/api/nusp/painel",                authRequired, authorizeRoles(...NUSP_TODOS), nuspPainel.painel);
  app.get   ("/api/nusp/exportar",              authRequired, authorizeRoles(...NUSP_TODOS), nuspPainel.exportar);
  app.get   ("/api/nusp/atividades",            authRequired, authorizeRoles(...NUSP_TODOS), nusp.listarAtividades);
  app.get   ("/api/nusp/atividades/:id",        authRequired, authorizeRoles(...NUSP_TODOS), nusp.detalheAtividade);
  app.post  ("/api/nusp/atividades",            authRequired, authorizeRoles(...NUSP_OPERA), nusp.criarAtividade);
  app.put   ("/api/nusp/atividades/:id",        authRequired, authorizeRoles(...NUSP_OPERA), nusp.editarAtividade);
  app.delete("/api/nusp/atividades/:id",        authRequired, authorizeRoles(...NUSP_OPERA), nusp.excluirAtividade);
  app.post  ("/api/nusp/atividades/:id/participantes",           authRequired, authorizeRoles(...NUSP_OPERA), nusp.adicionarParticipantes);
  app.post  ("/api/nusp/atividades/:id/participantes/importar",  authRequired, authorizeRoles(...NUSP_OPERA), comUploadTratado(upload.single("arquivo")), nusp.importarParticipantes);
  app.put   ("/api/nusp/participacoes/:id",     authRequired, authorizeRoles(...NUSP_OPERA), nusp.editarParticipacao);
  app.delete("/api/nusp/participacoes/:id",     authRequired, authorizeRoles(...NUSP_OPERA), nusp.removerParticipacao);
  app.post  ("/api/nusp/evidencias",            authRequired, authorizeRoles(...NUSP_OPERA), nusp.adicionarEvidencia);
  app.delete("/api/nusp/evidencias/:id",        authRequired, authorizeRoles(...NUSP_OPERA), nusp.removerEvidencia);
  // Arquivo como evidência (Pacote 4): guardado no volume; só a equipe técnica baixa (gestor recebe 403).
  app.post  ("/api/nusp/evidencias/arquivo",     authRequired, authorizeRoles(...NUSP_OPERA), comUploadTratado(upload.single("arquivo")), nusp.anexarArquivo);
  app.get   ("/api/nusp/evidencias/:id/arquivo", authRequired, authorizeRoles(...NUSP_OPERA), nusp.baixarArquivo);
  // Fale Comigo (Pacote 4): texto só para coordenador/analista; os indicadores são só números e abertos ao gestor.
  app.get   ("/api/nusp/demandas/indicadores",   authRequired, authorizeRoles(...NUSP_TODOS), nuspDem.indicadores);
  app.get   ("/api/nusp/demandas",               authRequired, authorizeRoles(...NUSP_OPERA), nuspDem.listar);
  app.get   ("/api/nusp/demandas/:id",           authRequired, authorizeRoles(...NUSP_OPERA), nuspDem.detalhe);
  app.post  ("/api/nusp/demandas",               authRequired, authorizeRoles(...NUSP_OPERA), nuspDem.criar);
  app.put   ("/api/nusp/demandas/:id",           authRequired, authorizeRoles(...NUSP_OPERA), nuspDem.editar);
  app.post  ("/api/nusp/demandas/:id/status",    authRequired, authorizeRoles(...NUSP_OPERA), nuspDem.mudarStatus);
  app.delete("/api/nusp/demandas/:id",           authRequired, authorizeRoles(...NUSP_COORD), nuspDem.excluir);
  // Relatório mensal (Pacote 4): agregado, sem nome de ninguém; os três perfis do Núcleo leem.
  app.get   ("/api/nusp/relatorio-mensal",         authRequired, authorizeRoles(...NUSP_TODOS), nuspRel.relatorio);
  app.get   ("/api/nusp/relatorio-mensal/exportar", authRequired, authorizeRoles(...NUSP_TODOS), nuspRel.exportar);
  app.get   ("/api/nusp/planos",                authRequired, authorizeRoles(...NUSP_TODOS), nusp.listarPlanos);
  app.get   ("/api/nusp/planos/:id",            authRequired, authorizeRoles(...NUSP_TODOS), nusp.detalhePlano);
  app.post  ("/api/nusp/planos",                authRequired, authorizeRoles(...NUSP_OPERA), nusp.criarPlano);
  app.put   ("/api/nusp/planos/:id",            authRequired, authorizeRoles(...NUSP_OPERA), nusp.editarPlano);
  app.delete("/api/nusp/planos/:id",            authRequired, authorizeRoles(...NUSP_COORD), nusp.excluirPlano);
  app.get   ("/api/nusp/materiais",             authRequired, authorizeRoles(...NUSP_TODOS), nusp.listarMateriais);
  app.post  ("/api/nusp/materiais",             authRequired, authorizeRoles(...NUSP_OPERA), nusp.salvarMaterial);
  app.put   ("/api/nusp/materiais/:id",         authRequired, authorizeRoles(...NUSP_OPERA), nusp.salvarMaterial);
  app.delete("/api/nusp/materiais/:id",         authRequired, authorizeRoles(...NUSP_COORD), nusp.excluirMaterial);
  // Acolhimento individual (Pacote 2). Camada RESTRITA: coordenador e analista (o analista só vê os seus);
  // gestor_nusp/super_admin recebem 403 dentro do controller. Os indicadores são agregados (mínimo de 5) e abertos ao gestor.
  app.get   ("/api/nusp/acolhimentos/indicadores", authRequired, authorizeRoles(...NUSP_TODOS), nuspAcolh.indicadores);
  app.get   ("/api/nusp/acolhimentos",           authRequired, authorizeRoles(...NUSP_OPERA), nuspAcolh.listar);
  app.get   ("/api/nusp/acolhimentos/:id",       authRequired, authorizeRoles(...NUSP_OPERA), nuspAcolh.detalhe);
  app.post  ("/api/nusp/acolhimentos",           authRequired, authorizeRoles(...NUSP_OPERA), nuspAcolh.criar);
  app.put   ("/api/nusp/acolhimentos/:id",       authRequired, authorizeRoles(...NUSP_OPERA), nuspAcolh.editar);
  app.delete("/api/nusp/acolhimentos/:id",       authRequired, authorizeRoles(...NUSP_COORD), nuspAcolh.excluir);
  app.get   ("/api/nusp/acessos",                authRequired, authorizeRoles(...NUSP_COORD), nuspAcolh.acessos);
  // Pesquisa de riscos psicossociais (Pacote 3). Resultados AGREGADOS (supressão de células < 5) abertos aos três perfis;
  // respostas individuais (camada restrita, leitura registrada em nusp_acessos_log) só para o coordenador.
  app.get   ("/api/nusp/pesquisas",                          authRequired, authorizeRoles(...NUSP_TODOS), nuspPesq.listar);
  app.post  ("/api/nusp/pesquisas/importar",                 authRequired, authorizeRoles(...NUSP_COORD), comUploadTratado(upload.single("arquivo")), nuspPesq.importar);
  app.get   ("/api/nusp/pesquisas/:id/resultados",           authRequired, authorizeRoles(...NUSP_TODOS), nuspPesq.resultados);
  app.get   ("/api/nusp/pesquisas/:id/exportar",             authRequired, authorizeRoles(...NUSP_TODOS), nuspPesq.exportar);
  app.get   ("/api/nusp/pesquisas/:id/individuais",          authRequired, authorizeRoles(...NUSP_COORD), nuspPesq.individuais);
  app.get   ("/api/nusp/pesquisas/:id/individuais/:rid",     authRequired, authorizeRoles(...NUSP_COORD), nuspPesq.individual);
  app.post  ("/api/nusp/pesquisas/:id/recalcular",           authRequired, authorizeRoles(...NUSP_COORD), nuspPesq.recalcular);
  app.post  ("/api/nusp/pesquisas/:id/planos-sugeridos",     authRequired, authorizeRoles(...NUSP_COORD), nuspPesq.planosSugeridos);
  app.delete("/api/nusp/pesquisas/:id",                      authRequired, authorizeRoles(...NUSP_COORD), nuspPesq.excluir);

  // Importação da planilha antiga (Visão Nacional): só coordenador_nusp. ?simular=1 não grava.
  app.post  ("/api/nusp/importar", authRequired, authorizeRoles(...NUSP_COORD), comUploadTratado(upload.single("arquivo")), async (req, res) => {
    try {
      const ctx = require("../lib/nuspBase").contexto(req, res); if (!ctx) return;
      if (!req.file?.buffer) return res.status(400).json({ ok: false, message: "Envie a planilha (.xlsx) no campo 'arquivo'" });
      const simular = String(req.query.simular) === "1";
      const incluirEscutas = String(req.query.escutas) === "1";
      const relatorio = await importarPlanilhaNusp({ empresaId: ctx.empresaId, usuario: req.user, buffer: req.file.buffer, simular, incluirEscutas });
      if (!simular) {
        require("../services/auditoria").registrarAuditoria({
          usuario: req.user, acao: "importar", entidade: "nusp_planilha", entidadeId: null,
          resumo: `Importou a planilha do Núcleo: ${relatorio.atividades.importadas} atividade(s), ${relatorio.planos.importados} plano(s), ${relatorio.participantes.gravados} participação(ões)${incluirEscutas ? ` e ${relatorio.escutas.importadas} acolhimento(s) individual(is) (só dados administrativos)` : ""}`,
          ip: req.ip,
        });
      }
      return res.json({ ok: true, ...relatorio });
    } catch (e) {
      console.error("[nusp.importar]", e);
      return res.status(e.status || 500).json({ ok: false, message: e.status ? e.message : "Erro ao importar a planilha do Núcleo" });
    }
  });
}

module.exports = { registrar };
