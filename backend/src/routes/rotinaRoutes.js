/**
 * rotinaRoutes.js — Célula baby, rotina do instrutor, Radar preventivo, provas em papel.
 * Movido de src/index.js em 04/12/2026 (Pacote 18), sem alterar as rotas nem a ordem de registro.
 */
const { authRequired, authorizeRoles, requireSuperAdmin } = require("../middlewares/auth");
const celulaBabyCtrl = require("../controllers/celulaBabyController");
const rotinaCtrl = require("../controllers/rotinaController");

function registrar({ app, upload, comUploadTratado }) {
  // Célula baby (16/10/2026) — acompanhamento da curva de aprendizagem feito pelo
  // instrutor nos 7 primeiros dias de operação. Ver controllers/celulaBabyController.js.
  // Instrutor só enxerga/edita as próprias turmas (checado no controller).
  const CELULA_LER = ["coordenador", "assistente_treinamento", "instrutor", "supervisor", "superintendente"];
  const CELULA_ESCREVER = ["coordenador", "assistente_treinamento", "instrutor"];
  app.get("/api/celulas-baby", authRequired, authorizeRoles(...CELULA_LER), celulaBabyCtrl.listar);
  app.get("/api/celulas-baby/:id", authRequired, authorizeRoles(...CELULA_LER), celulaBabyCtrl.detalhar);
  app.get("/api/celulas-baby/:id/exportar", authRequired, authorizeRoles(...CELULA_LER), celulaBabyCtrl.exportar);
  app.put("/api/celulas-baby/:id", authRequired, authorizeRoles(...CELULA_ESCREVER), celulaBabyCtrl.atualizar);
  app.put("/api/celulas-baby/:id/pessoas/:pessoaId", authRequired, authorizeRoles(...CELULA_ESCREVER), celulaBabyCtrl.atualizarPessoa);
  app.post("/api/celulas-baby/:id/indicadores", authRequired, authorizeRoles(...CELULA_ESCREVER), celulaBabyCtrl.criarIndicador);
  app.post("/api/celulas-baby/:id/indicadores/copiar", authRequired, authorizeRoles(...CELULA_ESCREVER), celulaBabyCtrl.copiarIndicadores);
  app.put("/api/celulas-baby/:id/indicadores/:indicadorId", authRequired, authorizeRoles(...CELULA_ESCREVER), celulaBabyCtrl.editarIndicador);
  app.delete("/api/celulas-baby/:id/indicadores/:indicadorId", authRequired, authorizeRoles(...CELULA_ESCREVER), celulaBabyCtrl.excluirIndicador);
  app.put("/api/celulas-baby/:id/lancamentos", authRequired, authorizeRoles(...CELULA_ESCREVER), celulaBabyCtrl.salvarLancamentos);
  app.post("/api/celulas-baby/:id/iniciar", authRequired, authorizeRoles(...CELULA_ESCREVER), celulaBabyCtrl.iniciar);
  app.post("/api/celulas-baby/:id/encerrar", authRequired, authorizeRoles(...CELULA_ESCREVER), celulaBabyCtrl.encerrar);
  app.post("/api/celulas-baby/:id/reabrir", authRequired, authorizeRoles("coordenador", "assistente_treinamento"), celulaBabyCtrl.reabrir);

  // Rotina do instrutor (16/10/2026) — checklist/responsabilidades/diário da Avaliação
  // Técnica e atividades do instrutor (somam na CH). Ver controllers/rotinaController.js.
  // Instrutor só edita as próprias turmas e atividades (checado no controller).
  const ROTINA_LER = ["coordenador", "assistente_treinamento", "instrutor", "supervisor", "superintendente"];
  const ROTINA_ESCREVER = ["coordenador", "assistente_treinamento", "instrutor"];
  const ROTINA_GESTAO = ["coordenador", "assistente_treinamento"];
  // Provas no papel: o analista de conteúdo também importa e lança (Gestão de Turmas completa, 23/10/2026).
  const PROVAS_LER = [...ROTINA_LER, "analista_conteudo"];
  const PROVAS_ESCREVER = [...ROTINA_ESCREVER, "analista_conteudo"];
  // Painel de aderência (Fase 3): leitura; o instrutor vê só as próprias turmas (checado no controller).
  const rotinaAderenciaCtrl = require("../controllers/rotinaAderenciaController");
  app.get("/api/rotina/aderencia", authRequired, authorizeRoles(...ROTINA_LER), rotinaAderenciaCtrl.painel);
  app.get("/api/rotina/aderencia/pendencias", authRequired, authorizeRoles(...ROTINA_LER), rotinaAderenciaCtrl.pendencias);
  app.get("/api/rotina/aderencia/exportar", authRequired, authorizeRoles(...ROTINA_LER), rotinaAderenciaCtrl.exportar);
  // Radar preventivo (Pacote 1): prontidão da turma e risco de certificação. Leitura; o instrutor vê só as próprias (checado no controller).
  const preventivoCtrl = require("../controllers/preventivoController");
  app.get("/api/preventivo/prontidao", authRequired, authorizeRoles(...ROTINA_LER), preventivoCtrl.prontidao);
  app.get("/api/preventivo/risco-certificacao", authRequired, authorizeRoles(...ROTINA_LER), preventivoCtrl.riscoCertificacao);
  // Pacote 2: carga futura (instrutor vê só a própria linha) e demanda do R&S para o T&D (só gestão e assistente).
  app.get("/api/preventivo/carga-futura", authRequired, authorizeRoles(...ROTINA_LER), preventivoCtrl.cargaFutura);
  app.get("/api/preventivo/demanda-rs", authRequired, authorizeRoles("coordenador", "assistente_treinamento", "supervisor", "superintendente"), preventivoCtrl.demandaRS);
  const RADAR_SEMANAL = ["coordenador", "assistente_treinamento", "supervisor", "superintendente"];
  app.get("/api/preventivo/radar-semanal", authRequired, authorizeRoles(...RADAR_SEMANAL), preventivoCtrl.radarSemanal);
  app.get("/api/preventivo/qualidade", authRequired, authorizeRoles(...RADAR_SEMANAL), preventivoCtrl.qualidade);
  app.post("/api/preventivo/radar-itens/:id/resolver", authRequired, authorizeRoles(...RADAR_SEMANAL), preventivoCtrl.radarResolver);
  app.post("/api/preventivo/radar-itens/:id/ignorar", authRequired, authorizeRoles(...RADAR_SEMANAL), preventivoCtrl.radarIgnorar);
  app.post("/api/preventivo/radar-itens/:id/reabrir", authRequired, authorizeRoles(...RADAR_SEMANAL), preventivoCtrl.radarReabrir);
  // Radar semanal: gera o retrato da semana na hora (o agendamento é toda segunda às 07h, em jobs/scheduler.js).
  // 26/11/2026 (teste de isolamento de escrita): as rotas /api/admin/jobs/* rodam o trabalho de TODOS os ambientes
  // (radar, resumo diário, lembretes, certificados, conquistas, backup) — antes qualquer coordenador/supervisor/
  // superintendente de um ambiente podia disparar isso para os outros. Agora só o Super Admin dispara à mão; o agendamento
  // automático (jobs/scheduler.js) não muda. Nenhuma tela usava estas rotas.
  app.post("/api/admin/jobs/rodar-radar-semanal", authRequired, requireSuperAdmin, async (req, res) => {
    try {
      const resultado = await require("../services/radarSemanalService").gerarSemana({ forcar: true });
      return res.json({ ok: true, resultado });
    } catch (error) {
      console.error("Erro ao gerar o Radar semanal:", error);
      return res.status(500).json({ ok: false, message: "Erro ao gerar o Radar semanal." });
    }
  });
  app.get("/api/rotina/turmas/:id", authRequired, authorizeRoles(...ROTINA_LER), rotinaCtrl.estadoDaTurma);
  app.put("/api/rotina/turmas/:id/checklist/:itemId", authRequired, authorizeRoles(...ROTINA_ESCREVER), rotinaCtrl.responderChecklist);
  app.put("/api/rotina/turmas/:id/tarefas/:tarefaId", authRequired, authorizeRoles(...ROTINA_ESCREVER), rotinaCtrl.marcarTarefa);
  app.put("/api/rotina/turmas/:id/diario/:data", authRequired, authorizeRoles(...ROTINA_ESCREVER), rotinaCtrl.salvarDiario);
  app.put("/api/rotina/turmas/:id/atividades", authRequired, authorizeRoles(...ROTINA_ESCREVER), rotinaCtrl.escolherAtividades);
  app.get("/api/rotina/turmas/:id/avaliacao", authRequired, authorizeRoles(...ROTINA_LER), rotinaCtrl.obterAvaliacao);
  app.put("/api/rotina/turmas/:id/avaliacao", authRequired, authorizeRoles(...ROTINA_ESCREVER), rotinaCtrl.salvarAvaliacao);
  app.post("/api/rotina/turmas/:id/avaliacao/reabrir", authRequired, authorizeRoles(...ROTINA_GESTAO), rotinaCtrl.reabrirAvaliacao);
  app.get("/api/rotina/turmas/:id/avaliacao/exportar", authRequired, authorizeRoles(...ROTINA_LER), rotinaCtrl.exportarAvaliacao);

  // Importação de provas feitas no papel (16/10/2026): foto/PDF + lançamento assistido.
  // Só a confirmação grava notas; desfazer é da coordenação.
  const provasPapelCtrl = require("../controllers/provasPapelController");
  app.get   ("/api/provas-papel/turmas/:id", authRequired, authorizeRoles(...PROVAS_LER), provasPapelCtrl.listarDaTurma);
  app.post  ("/api/provas-papel/turmas/:id/lotes", authRequired, authorizeRoles(...PROVAS_ESCREVER), provasPapelCtrl.criarLote);
  app.get   ("/api/provas-papel/lotes/:id", authRequired, authorizeRoles(...PROVAS_LER), provasPapelCtrl.obterLote);
  app.put   ("/api/provas-papel/lotes/:id", authRequired, authorizeRoles(...PROVAS_ESCREVER), provasPapelCtrl.salvarLote);
  app.delete("/api/provas-papel/lotes/:id", authRequired, authorizeRoles(...PROVAS_ESCREVER), provasPapelCtrl.excluirLote);
  app.post  ("/api/provas-papel/lotes/:id/confirmar", authRequired, authorizeRoles(...PROVAS_ESCREVER), provasPapelCtrl.confirmarLote);
  app.post  ("/api/provas-papel/lotes/:id/desfazer", authRequired, authorizeRoles(...ROTINA_GESTAO), provasPapelCtrl.desfazerLote);
  app.get   ("/api/provas-papel/lotes/:id/exportar", authRequired, authorizeRoles(...PROVAS_LER), provasPapelCtrl.exportarLote);
  app.get   ("/api/provas-papel/lotes/:id/modelo", authRequired, authorizeRoles(...PROVAS_ESCREVER), provasPapelCtrl.modeloPlanilha);
  app.post  ("/api/provas-papel/lotes/:id/planilha", authRequired, authorizeRoles(...PROVAS_ESCREVER), comUploadTratado(upload.single("arquivo")), provasPapelCtrl.lerPlanilha);
  app.post  ("/api/provas-papel/lotes/:id/arquivos", authRequired, authorizeRoles(...PROVAS_ESCREVER), comUploadTratado(upload.single("arquivo")), provasPapelCtrl.anexarArquivo);
  app.delete("/api/provas-papel/lotes/:id/arquivos/:arquivoId", authRequired, authorizeRoles(...PROVAS_ESCREVER), provasPapelCtrl.removerArquivo);
  app.get   ("/api/provas-papel/lotes/:id/arquivos/:arquivoId/url", authRequired, authorizeRoles(...PROVAS_LER), provasPapelCtrl.urlArquivo);
  app.post("/api/rotina/registros", authRequired, authorizeRoles(...ROTINA_ESCREVER), rotinaCtrl.criarRegistro);
  app.put("/api/rotina/registros/:id", authRequired, authorizeRoles(...ROTINA_ESCREVER), rotinaCtrl.editarRegistro);
  app.delete("/api/rotina/registros/:id", authRequired, authorizeRoles(...ROTINA_ESCREVER), rotinaCtrl.excluirRegistro);
  app.get("/api/rotina/minhas-atividades", authRequired, authorizeRoles(...ROTINA_ESCREVER), rotinaCtrl.listarMinhas);
  app.get("/api/rotina/minhas-atividades/exportar", authRequired, authorizeRoles(...ROTINA_ESCREVER), rotinaCtrl.exportarRegistros);
  app.get("/api/rotina/catalogo", authRequired, authorizeRoles(...ROTINA_LER), rotinaCtrl.listarCatalogo);
  app.post("/api/rotina/catalogo", authRequired, authorizeRoles(...ROTINA_ESCREVER), rotinaCtrl.criarCatalogo);
  app.put("/api/rotina/catalogo/:id", authRequired, authorizeRoles(...ROTINA_GESTAO), rotinaCtrl.editarCatalogo);
  app.get("/api/rotina/modelos", authRequired, authorizeRoles(...ROTINA_GESTAO), rotinaCtrl.obterModelos);
  app.put("/api/rotina/modelos", authRequired, authorizeRoles(...ROTINA_GESTAO), rotinaCtrl.salvarModelos);
}

module.exports = { registrar };
