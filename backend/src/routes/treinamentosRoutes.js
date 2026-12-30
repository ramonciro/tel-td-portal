/**
 * treinamentosRoutes.js — Treinamentos (turmas): importação, relatórios, RP de origem, participantes, aulas, presença, salas, subtipos e reembolso de transporte.
 * Cortado do index.js (Pacote 25, 18/12/2026): código movido sem alteração, na MESMA posição de registro (a ordem das rotas
 * importa e é travada pelo tests/rotas-inventario.test.js).
 */
const pool = require("../lib/db");
const SalaAmbiente = require("../services/salaAmbienteService");
const createCrudRouter = require("../routes/entityCrud");
const instrutoresTurmaCtrl = require("../controllers/instrutoresTurmaController");
const { gerarCronogramaAutomatico, listTurmaAulas, getResumoTurmaAulas, getTurmaAulaById, createTurmaAula, updateTurmaAula, deleteTurmaAula, gerarCronogramaTurma, duplicarPlanoAulas } = require("../controllers/turmaAulasController");
const { authRequired, authorizeRoles } = require("../middlewares/auth");
const { registrarAuditoria } = require("../services/auditoria");
const { normalizeSubtipo, ehSubtipoAvaliacaoTecnica } = require("../lib/subtipos");
const { normalizarModalidade, modalidadeDaDescricao, sincronizarTagNaDescricao } = require("../lib/modalidade");
const { validarRpDaTurma, rpsElegiveis, sugestoesEmLote, rpDaTurma } = require("../services/rpOrigemService");
const { turmaEhRetroativa, buscarConflitosSala } = require("../services/salaConflitoService");
const { tenantScopeFor } = require("../lib/tenantScope");
const { usuarioTemAcessoAoCliente, filtroClientesSQL } = require("../lib/acessoCliente");
const { pessoaIdDoUsuario } = require("../services/pessoasService");
const { condicaoIdentidade } = require("../lib/identidadeTreinando");
const { getParticipantesByTreinamento, buscarPessoasParaTurma, createParticipanteTreinamento, importarParticipantesExcel, baixarModeloImportacaoParticipantes, exportarPrimeiraAula, salvarChamadaParticipantes, deleteParticipanteTreinamento, registrarDesistencia, desfazerDesistencia, deleteParticipantesTreinamentoBulk } = require("../controllers/treinamentoParticipantesController");
const { listarPresencaAula, inicializarPresencaAula, salvarPresencaAula, resumoPresencaAula } = require("../controllers/presencaAulasController");
const { listarSalas, disponibilidadeSalas, definirSalaNoAmbiente, agendaDasSalas, criarBloqueio, cancelarBloqueio, criarSala, atualizarSala, desativarSala } = require("../controllers/salasController");
const { listar: listarSubtipos, criar: criarSubtipo, atualizar: atualizarSubtipo, desativar: desativarSubtipo } = require("../controllers/subtiposController");
const { listarTurmasElegiveis: listarTurmasAvaliacaoTecnica, obterListaNominal, exportarListaNominal, salvarDadosBancarios } = require("../controllers/reembolsoTransporteController");

function registrar({ app, comUploadTratado, upload }) {
// Importação de turmas em lote (02/12/2026): modelo .xlsx + "Conferir antes" (simular=1) + importar. Só o coordenador.
// Fica ANTES de /api/treinamentos/:id, senão :id captura o nome da rota. Cada turma passa pelo sanitizarEscritaTreinamento
// (as mesmas regras do formulário) e depois pelo cronograma automático (decisão 21).
const importadorTurmas = require("../controllers/importarTurmasController").criarImportador({
  sanitizar: sanitizarEscritaTreinamento,
  aposCriar: ({ id, data }) => gerarCronogramaAutomatico({ id, data }),
});
app.get("/api/treinamentos/modelo-importacao-turmas", authRequired, authorizeRoles("coordenador"), importadorTurmas.baixarModelo);
app.post("/api/treinamentos/importar-turmas", authRequired, authorizeRoles("coordenador"), comUploadTratado(upload.single("arquivo")), importadorTurmas.importar);

// Mesma ferramenta dentro do módulo de Treinamentos (01/12/2026): o coordenador unifica só o próprio ambiente;
// o Super Admin enxerga todos. A lógica é a mesma do /api/admin/unificar-supervisores.
const escopoUnificarSupervisores = (req) => (String(req.user?.perfil || "").toLowerCase() === "super_admin" ? null : (req.empresaId ?? req.user?.empresa_id ?? -1));
app.get("/api/treinamentos/unificar-supervisores", authRequired, authorizeRoles("coordenador"), async (req, res) => {
  try {
    return res.json({ ok: true, ...(await require("../services/unificarSupervisoresService").analisar({ empresaId: escopoUnificarSupervisores(req) })) });
  } catch (error) {
    console.error("[unificar-supervisores] analisar:", error.message);
    return res.status(500).json({ ok: false, message: "Não foi possível analisar os nomes dos supervisores." });
  }
});
app.post("/api/treinamentos/unificar-supervisores", authRequired, authorizeRoles("coordenador"), async (req, res) => {
  try {
    const r = await require("../services/unificarSupervisoresService").aplicar(req.body?.decisoes, { empresaId: escopoUnificarSupervisores(req) });
    registrarAuditoria({
      usuario: req.user, acao: "editar", entidade: "supervisor_unificado", entidadeId: null,
      resumo: `${req.user?.nome || "Alguém"} unificou ${r.unificados} nome(s) de supervisor: ${r.detalhe.map((d) => `${d.variantes.join(" / ")} → ${d.canonico}`).join("; ").slice(0, 400)}`,
      ip: req.ip,
    });
    return res.json({ ok: true, ...r });
  } catch (error) {
    if (error.status) return res.status(error.status).json({ ok: false, message: error.message });
    console.error("[unificar-supervisores] aplicar:", error.message);
    return res.status(500).json({ ok: false, message: "Não foi possível unificar os nomes. Nada foi alterado." });
  }
});

app.delete(
  "/api/treinamentos/:id",
  authRequired,
  authorizeRoles("coordenador"),
  async (req, res) => {
    // Pacote 2 (débito técnico, 2026-09): as 7 exclusões abaixo rodavam como
    // queries soltas no pool, sem transação — se a conexão caísse no meio
    // (ex.: entre apagar turma_aulas e apagar treinamentos), sobrava dado
    // órfão sem chance de rollback. Envolvido numa única transação, no mesmo
    // padrão já usado em createEmpresa/deleteEmpresa (adminController.js).
    const conn = await pool.getConnection();
    try {
      const { id } = req.params;

      // Isolamento por tenant: um coordenador de uma empresa não pode
      // excluir um treinamento de outra empresa mesmo sabendo o id (esta
      // rota é escrita à mão, fora do entityCrud.js, então precisa do mesmo
      // guard manualmente). req.empresaId nulo (ex.: super_admin, ou dado
      // legado sem empresa atribuída) mantém o comportamento antigo.
      const tenantCheck = req.empresaId ? ` AND empresa_id = ${pool.escape(req.empresaId)}` : "";
      const [linhas] = await conn.query(`SELECT * FROM treinamentos WHERE id = ?${tenantCheck}`, [id]);
      const antes = linhas[0] || null;
      if (!antes) {
        conn.release();
        return res.status(404).json({ ok: false, message: "Treinamento não encontrado" });
      }

      await conn.beginTransaction();
      await conn.query(`DELETE FROM presenca_aulas WHERE treinamento_id = ?`, [id]);
      await conn.query(`DELETE FROM turma_aulas WHERE treinamento_id = ?`, [id]);
      await conn.query(`DELETE FROM treinamento_participantes WHERE treinamento_id = ?`, [id]);
      await conn.query(`DELETE FROM presencas WHERE treinamento_id = ?`, [id]);
      await conn.query(`DELETE FROM avaliacoes WHERE treinamento_id = ?`, [id]);
      await conn.query(`DELETE FROM materiais_avaliativos WHERE treinamento_id = ?`, [id]);
      await conn.query(`DELETE FROM treinamentos WHERE id = ?`, [id]);
      await conn.commit();
      conn.release();

      registrarAuditoria({
        usuario: req.user,
        acao: "excluir",
        entidade: "treinamento",
        entidadeId: id,
        resumo: `${req.user?.nome || "Alguém"} excluiu o treinamento "${antes?.tema || "?"}" (${antes?.cliente || "?"}) e todos os dados relacionados (presenças, aulas, avaliações, participantes)`,
        dadosAntes: antes,
        ip: req.ip,
      });

      return res.json({
        ok: true,
        message: "Treinamento e dados relacionados excluídos com sucesso",
      });
    } catch (error) {
      try { await conn.rollback(); } catch (_) {}
      conn.release();
      console.error("[treinamentos] excluir:", error.message);
      return res.status(500).json({
        ok: false,
        message: "Erro ao excluir treinamento",
      });
    }
  }
);

// Correção de 29/09/2026 (achado ao investigar o pedido do Ramon sobre CH):
// "Carga horária" é um campo de texto livre no formulário ("Ex.: 20h"), e o
// banco guarda em uma coluna DECIMAL. Sem normalizar, um valor digitado no
// formato brasileiro (vírgula decimal, ex.: "0,4") ou com a unidade junto
// ("20h") quebra o UPDATE inteiro da turma com "Incorrect decimal value" —
// erro que Ramon bateu ao tentar salvar uma edição (turma #232, carga_horaria
// = "0,4"). Converte vírgula em ponto e descarta sufixos como "h" antes de
// gravar; se não achar nenhum número no texto, deixa como veio (o UPDATE
// então falha do mesmo jeito, mas por um valor realmente inválido, não por
// formatação regional).
function normalizarCargaHoraria(valor) {
  if (valor === null || valor === undefined) return valor;
  const texto = String(valor).trim().replace(",", ".");
  // Campo vazio: o formulário manda "" e o MySQL de produção (modo estrito)
  // recusa texto vazio em coluna DECIMAL — erro 500 ao criar/editar turma sem
  // carga horária (20/10/2026, turma "Treinamento X Prova SAC"). Vazio = sem CH.
  if (texto === "") return null;
  const match = texto.match(/-?\d+(\.\d+)?/);
  if (!match) {
    const erro = new Error("Carga horária inválida — use só números (ex.: 8 ou 1,5).");
    erro.status = 400;
    throw erro;
  }
  const numero = Number(match[0]);
  if (!Number.isFinite(numero)) {
    const erro = new Error("Carga horária inválida — use só números (ex.: 8 ou 1,5).");
    erro.status = 400;
    throw erro;
  }
  return numero;
}

// Outros campos numéricos opcionais da turma: texto vazio vira "sem valor".
function vazioParaNulo(dados, campos) {
  for (const c of campos) {
    if (c in dados && typeof dados[c] === "string" && dados[c].trim() === "") dados[c] = null;
  }
}

/**
 * Pacote Salas/Assistente/CPF/Horas/Farol MPT (15/09/2026) — beforeWrite de
 * /api/treinamentos:
 *   1. Valida subtipo contra a lista fixa (decisão 20 — mesmo padrão de
 *      acoes_desenvolvimento.subtipo, agora com a validação que faltava).
 *   2. Valida hora_inicio/hora_fim (decisão 5) quando informados.
 *   3. Checagem de conflito de sala (decisões 1, 7, 8, 9): bloqueia só
 *      quando a turma não é retroativa — turma já concluída (data_fim no
 *      passado) recebe o cadastro normalmente, sem bloqueio, porque o
 *      conflito nesse caso é só um dado histórico, não um problema real de
 *      agenda (a mesma regra que o painel de disponibilidade usa, ver
 *      salaConflitoService.js).
 *   4. Normaliza carga_horaria (vírgula/unidade) antes de gravar — achado de
 *      29/09/2026, ver normalizarCargaHoraria acima.
 */
async function sanitizarEscritaTreinamento(data, req, ctx) {
  const dados = { ...data };

  // TBT (22/10/2026): um instrutor ADICIONAL também edita a turma. A tela do
  // instrutor manda o próprio nome em "instrutor" — sem esta trava, o co-instrutor
  // ao salvar viraria o instrutor principal. Instrutor nunca troca o principal.
  if (String(req?.user?.perfil || "").toLowerCase().trim() === "instrutor" && ctx?.antes?.id) {
    dados.instrutor = ctx.antes.instrutor;
  }

  if ("subtipo" in dados) {
    dados.subtipo = await normalizeSubtipo(dados.subtipo, ctx?.antes?.subtipo, ctx?.antes?.empresa_id || req?.empresaId || null);
  }

  if ("carga_horaria" in dados) {
    dados.carga_horaria = normalizarCargaHoraria(dados.carga_horaria);
  }
  // Supervisor (01/12/2026): digitado/colado com outra grafia vira o nome do cadastro ("Amilis" -> "Âmilis").
  if (typeof dados.supervisor === "string" && dados.supervisor.trim()) {
    const canoniza = await require("../services/unificarSupervisoresService").criarCanonizador(ctx?.antes?.empresa_id ?? req?.empresaId ?? null);
    dados.supervisor = canoniza(dados.supervisor);
  }
  vazioParaNulo(dados, ["valor_passagem_vt", "presenca_minima_pct", "necessidade_id", "sala_id"]);

  // Modalidade (04/11/2026): a coluna é a fonte. Vem do campo `modalidade` ou, por compatibilidade com
  // telas antigas ainda abertas, da marcação [modalidade:x] da descrição. A marcação é mantida alinhada
  // à coluna. Turma online não ocupa sala física: sala e local saem na hora de gravar.
  {
    let mod;
    if ("modalidade" in dados) mod = normalizarModalidade(dados.modalidade);
    else if (typeof dados.descricao === "string" && /\[modalidade:/i.test(dados.descricao)) mod = modalidadeDaDescricao(dados.descricao);
    if (mod !== undefined) {
      if ("modalidade" in dados && String(dados.modalidade || "").trim() && !mod) {
        const erro = new Error("Modalidade inválida — escolha Online ou Presencial.");
        erro.status = 400;
        throw erro;
      }
      dados.modalidade = mod || null;
      if (typeof dados.descricao === "string") dados.descricao = sincronizarTagNaDescricao(dados.descricao, mod);
    }
    const modFinal = "modalidade" in dados ? dados.modalidade : normalizarModalidade(ctx?.antes?.modalidade);
    if (modFinal === "online") {
      dados.sala_id = null;
      dados.sala_outro_local = null;
    }
  }

  // RP de origem (27/10/2026): só coordenação e assistente mexem; a RP precisa ser do mesmo ambiente da turma.
  {
    const perfilRp = String(req?.user?.perfil || "").toLowerCase().trim();
    const podeMexerRp = ["coordenador", "assistente_treinamento"].includes(perfilRp);
    if (!podeMexerRp) delete dados.rp_id;
    // 17/11/2026: qualquer subtipo pode ter RP de origem (a turma é aberta a partir da RP do cliente).
    // Antes só Avaliação Técnica guardava e mudar o subtipo soltava o vínculo.
    if ("rp_id" in dados) {
      dados.rp_id = await validarRpDaTurma(dados.rp_id, ctx?.antes?.empresa_id || req?.empresaId || null);
    }
  }

  const horaInicio = dados.hora_inicio ?? ctx.antes?.hora_inicio ?? null;
  const horaFim = dados.hora_fim ?? ctx.antes?.hora_fim ?? null;
  if ((dados.hora_inicio !== undefined || dados.hora_fim !== undefined) && horaInicio && horaFim) {
    const padraoHora = /^\d{2}:\d{2}(:\d{2})?$/;
    if (!padraoHora.test(String(horaInicio)) || !padraoHora.test(String(horaFim))) {
      const erro = new Error("Horário de início/fim inválido — use o formato HH:MM.");
      erro.status = 400;
      throw erro;
    }
    if (String(horaFim) <= String(horaInicio)) {
      const erro = new Error("O horário de fim precisa ser depois do horário de início.");
      erro.status = 400;
      throw erro;
    }
  }

  const salaId = dados.sala_id !== undefined ? dados.sala_id : ctx.antes?.sala_id;
  const dataInicio = dados.data_inicio ?? dados.data ?? ctx.antes?.data_inicio ?? ctx.antes?.data;
  const dataFim = dados.data_fim ?? ctx.antes?.data_fim;

  // Salas por ambiente (17/11/2026): a sala escolhida precisa estar habilitada no ambiente da turma. Turma que já usa a
  // sala (sem trocá-la) não é barrada, para não travar a edição de turma antiga.
  const empresaDaTurma = ctx.antes?.empresa_id || req?.empresaId || null;
  const perfilSala = String(req?.user?.perfil || "").toLowerCase().trim();
  if (salaId && dados.sala_id !== undefined && String(dados.sala_id) !== String(ctx.antes?.sala_id ?? "") && !(await SalaAmbiente.salaDoAmbiente(salaId, empresaDaTurma))) {
    const erro = new Error("Esta sala não está habilitada no ambiente da turma. Habilite-a em Salas ou escolha outra.");
    erro.status = 400;
    throw erro;
  }

  if (salaId && dataInicio && dataFim && horaInicio && horaFim) {
    if (!turmaEhRetroativa(dataFim)) {
      const conflitos = await buscarConflitosSala({
        salaId,
        dataInicio,
        dataFim,
        horaInicio,
        horaFim,
        excluirTreinamentoId: ctx.antes?.id || null,
      });
      if (conflitos.length) {
        // Conflito com outro ambiente: sem tema/cliente (a Assistente, que vê todos os ambientes, continua vendo).
        const c = SalaAmbiente.mascarar(conflitos[0], perfilSala === "assistente_treinamento" ? null : empresaDaTurma);
        const erro = new Error(
          c.outro_ambiente
            ? `Sala já ocupada nesse horário por outro ambiente, de ${String(c.hora_inicio).slice(0, 5)} às ${String(c.hora_fim).slice(0, 5)}.`
            : c.tipo === "bloqueio"
            ? `Sala bloqueada nesse horário (${c.tema}), de ${String(c.hora_inicio).slice(0, 5)} às ${String(c.hora_fim).slice(0, 5)}.`
            : `Sala já reservada nesse horário pela turma "${c.tema}" (${c.cliente}), de ${c.hora_inicio} às ${c.hora_fim}.`
        );
        erro.status = 409;
        throw erro;
      }
    }
  }

  return dados;
}

// 16/11/2026 (antes do mount do CRUD, senão :id captura o nome da rota) — Auditoria de participantes por turma (número gravado × lista ativa × presenças fora da lista).
const auditoriaParticipantes = require("../controllers/auditoriaParticipantesController");
app.get(
  "/api/treinamentos/auditoria-participantes",
  authRequired,
  authorizeRoles("coordenador", "superintendente"),
  auditoriaParticipantes.listar
);
app.post(
  "/api/treinamentos/auditoria-participantes/sincronizar",
  authRequired,
  authorizeRoles("coordenador", "superintendente"),
  auditoriaParticipantes.sincronizar
);

// GET /api/treinamentos/exportar-selecionadas?ids=1,2,3 — Pacote 3 (redesign,
// 16/09/2026): a seleção múltipla de Gestão de Turmas usa esta rota pra
// exportar só as turmas marcadas, no mesmo padrão formatado dos outros
// exports (ver lib/excelExport.js). Precisa ficar ANTES do mount de
// createCrudRouter (linha abaixo) — senão a rota genérica de :id do CRUD
// capturaria "exportar-selecionadas" como se fosse um id.
app.get("/api/treinamentos/exportar-selecionadas", authRequired,
  // Varredura 20/10/2026: antes bastava estar logado (inclusive treinando) e
  // não havia recorte por cliente.
  authorizeRoles("coordenador", "supervisor", "instrutor", "assistente_treinamento", "analista_conteudo", "superintendente"),
  async (req, res) => {
  try {
    const ids = String(req.query.ids || "")
      .split(",")
      .map((v) => Number(v.trim()))
      .filter((v) => Number.isInteger(v) && v > 0);
    if (!ids.length) {
      return res.status(400).json({ ok: false, message: "Informe ao menos um id em ?ids=" });
    }

    const { empresaId } = tenantScopeFor(req, { crossTenantRoles: ["assistente_treinamento"] });
    const tenantCheck = empresaId ? " AND empresa_id = ?" : "";
    const placeholders = ids.map(() => "?").join(",");
    const params = empresaId ? [...ids, empresaId] : ids;

    const [linhasTodas] = await pool.query(
      `SELECT id, tema, cliente, instrutor, supervisor, publico, subtipo, status,
              data_inicio, data, data_fim, carga_horaria, participantes, sala_id, sala_outro_local
       FROM treinamentos WHERE id IN (${placeholders})${tenantCheck}
       ORDER BY COALESCE(data_inicio, data) DESC`,
      params
    );
    // Instrutor/supervisor ligados a um cliente só exportam turmas dele (a
    // Assistente, como na listagem, enxerga qualquer cliente).
    const ehAssistente = String(req.user?.perfil || "").toLowerCase() === "assistente_treinamento";
    const linhas = ehAssistente ? linhasTodas : linhasTodas.filter((l) => usuarioTemAcessoAoCliente(req, l.cliente));

    const salaIds = [...new Set(linhas.map((l) => l.sala_id).filter(Boolean))];
    const salaNomePorId = new Map();
    if (salaIds.length) {
      const [salas] = await pool.query(
        `SELECT id, nome FROM salas WHERE id IN (${salaIds.map(() => "?").join(",")})`,
        salaIds
      );
      salas.forEach((s) => salaNomePorId.set(s.id, s.nome));
    }

    const { novoWorkbook, adicionarTabela } = require("../lib/excelExport");
    const wb = novoWorkbook();
    adicionarTabela(wb, {
      nomeAba: "Turmas selecionadas",
      colunas: [
        { titulo: "Turma", chave: "tema", largura: 30 },
        { titulo: "Cliente", chave: "cliente", largura: 20 },
        { titulo: "Instrutor", chave: "instrutor", largura: 22 },
        { titulo: "Supervisor", chave: "supervisor", largura: 22 },
        { titulo: "Público", chave: "publico", largura: 18 },
        { titulo: "Subtipo", chave: "subtipo", largura: 20 },
        { titulo: "Status", chave: "status", largura: 16 },
        { titulo: "Sala", chave: "sala", largura: 18 },
        { titulo: "Data início", chave: "data_inicio", largura: 13, formato: "data" },
        { titulo: "Data fim", chave: "data_fim", largura: 13, formato: "data" },
        { titulo: "Carga horária", chave: "carga_horaria", largura: 13, formato: "decimal1" },
        { titulo: "Participantes previstos", chave: "participantes", largura: 16, formato: "inteiro" },
      ],
      linhas: linhas.map((l) => ({
        tema: l.tema || "-",
        cliente: l.cliente || "-",
        instrutor: l.instrutor || "-",
        supervisor: l.supervisor || "-",
        publico: l.publico || "-",
        subtipo: l.subtipo || "-",
        status: l.status || "-",
        sala: l.sala_outro_local || salaNomePorId.get(l.sala_id) || "-",
        data_inicio: l.data_inicio || l.data || null,
        data_fim: l.data_fim || null,
        carga_horaria: Number(l.carga_horaria || 0),
        participantes: Number(l.participantes || 0),
      })),
    });

    const buf = await wb.xlsx.writeBuffer();
    registrarAuditoria({
      usuario: req.user,
      acao: "exportar",
      entidade: "treinamento",
      // entidade_id no banco é int único — com várias turmas selecionadas
      // não há um id único pra gravar ali, então deixamos null e colocamos
      // a lista completa de ids no resumo (texto) pra manter a rastreabilidade.
      entidadeId: ids.length === 1 ? ids[0] : null,
      resumo: `${req.user?.nome || "Alguém"} exportou ${linhas.length} turma(s) selecionada(s) em Gestão de Turmas (ids: ${ids.join(",")})`,
      ip: req.ip,
    });
    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    res.setHeader("Content-Disposition", 'attachment; filename="turmas-selecionadas.xlsx"');
    return res.send(Buffer.from(buf));
  } catch (error) {
    console.error("[treinamentos] exportarSelecionadas:", error.message);
    return res.status(500).json({ ok: false, message: "Erro ao exportar as turmas selecionadas" });
  }
});

// ─── Relatório geral da turma (27/10/2026) ───────────────────────────────────
// JSON (tela de impressão/PDF) e Excel, de uma turma ou de várias (lote).
// Ficam ANTES do mount do CRUD pelo mesmo motivo de exportar-selecionadas.
const PERFIS_RELATORIO_TURMA = ["coordenador", "supervisor", "instrutor", "assistente_treinamento", "analista_conteudo", "superintendente"];
const LIMITE_RELATORIO_LOTE = 40;

async function carregarRelatoriosTurma(req, ids) {
  const { montarRelatoriosTurmas } = require("../services/relatorioTurmaService");
  const { empresaId } = tenantScopeFor(req, { crossTenantRoles: ["assistente_treinamento"] });
  const ehAssistente = String(req.user?.perfil || "").toLowerCase() === "assistente_treinamento";
  // Mesmo recorte por cliente da listagem: instrutor/supervisor ligados a um cliente só veem turmas dele.
  return montarRelatoriosTurmas(ids, {
    empresaId,
    perfil: req.user?.perfil,
    nomeUsuario: req.user?.nome,
    filtro: (r) => ehAssistente || usuarioTemAcessoAoCliente(req, r.turma.cliente),
  });
}

function idsDaQuery(req) {
  return [...new Set(String(req.query.ids || "").split(",").map((v) => Number(v.trim())).filter((v) => Number.isInteger(v) && v > 0))];
}

function enviarExcelRelatorio(res, wb, nome) {
  return wb.xlsx.writeBuffer().then((buf) => {
    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    res.setHeader("Content-Disposition", `attachment; filename="${nome}"`);
    return res.send(Buffer.from(buf));
  });
}

// Lote: GET /api/treinamentos/relatorio-lote?ids=1,2,3[&formato=xlsx]
app.get("/api/treinamentos/relatorio-lote", authRequired, authorizeRoles(...PERFIS_RELATORIO_TURMA), async (req, res) => {
  try {
    const ids = idsDaQuery(req);
    if (!ids.length) return res.status(400).json({ ok: false, message: "Informe ao menos um id em ?ids=" });
    if (ids.length > LIMITE_RELATORIO_LOTE) {
      return res.status(400).json({ ok: false, message: `Selecione no máximo ${LIMITE_RELATORIO_LOTE} turmas por vez.` });
    }
    const relatorios = await carregarRelatoriosTurma(req, ids);
    if (!relatorios.length) return res.status(404).json({ ok: false, message: "Nenhuma das turmas foi encontrada." });

    const xlsx = String(req.query.formato || "").toLowerCase() === "xlsx";
    registrarAuditoria({
      usuario: req.user,
      acao: "exportar",
      entidade: "treinamento",
      entidadeId: null,
      resumo: `${req.user?.nome || "Alguém"} gerou o relatório geral de ${relatorios.length} turma(s) (${xlsx ? "Excel" : "tela/PDF"}) (ids: ${ids.join(",")})`,
      ip: req.ip,
    });
    if (xlsx) {
      const { excelDoLote } = require("../services/relatorioTurmaExcel");
      return await enviarExcelRelatorio(res, excelDoLote(relatorios), "relatorio-turmas.xlsx");
    }
    return res.json({ ok: true, relatorios });
  } catch (error) {
    console.error("[treinamentos] relatorioLote:", error.message);
    return res.status(500).json({ ok: false, message: "Erro ao gerar o relatório das turmas" });
  }
});

// Uma turma: GET /api/treinamentos/:id/relatorio[?formato=xlsx]
app.get("/api/treinamentos/:id/relatorio", authRequired, authorizeRoles(...PERFIS_RELATORIO_TURMA), async (req, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ ok: false, message: "Turma inválida" });
    const [relatorio] = await carregarRelatoriosTurma(req, [id]);
    if (!relatorio) return res.status(404).json({ ok: false, message: "Turma não encontrada" });

    const xlsx = String(req.query.formato || "").toLowerCase() === "xlsx";
    registrarAuditoria({
      usuario: req.user,
      acao: "exportar",
      entidade: "treinamento",
      entidadeId: id,
      resumo: `${req.user?.nome || "Alguém"} gerou o relatório geral da turma "${relatorio.turma.tema}" (${xlsx ? "Excel" : "tela/PDF"})`,
      ip: req.ip,
    });
    if (xlsx) {
      const { excelDaTurma, nomeArquivoSeguro } = require("../services/relatorioTurmaExcel");
      return await enviarExcelRelatorio(res, excelDaTurma(relatorio), `relatorio-turma-${nomeArquivoSeguro(relatorio.turma.tema)}.xlsx`);
    }
    return res.json({ ok: true, relatorio });
  } catch (error) {
    console.error("[treinamentos] relatorioTurma:", error.message);
    return res.status(500).json({ ok: false, message: "Erro ao gerar o relatório da turma" });
  }
});

// ───────── RP de origem da turma (27/10/2026) ─────────
// Registradas ANTES do CRUD de treinamentos (senão /:id do CRUD engole estes caminhos).
const PERFIS_RP_ORIGEM = ["coordenador", "assistente_treinamento"];

function empresaDoPedidoRp(req) {
  const { empresaId, crossTenant } = tenantScopeFor(req, { crossTenantRoles: ["assistente_treinamento"] });
  if (!crossTenant) return empresaId;
  const q = Number(req.query.empresa_id);
  return Number.isInteger(q) && q > 0 ? q : null;
}

// Lista do seletor do formulário. ?data_inicio=&cliente=&tema=&turma_id=
app.get("/api/treinamentos/rps-elegiveis", authRequired, authorizeRoles(...PERFIS_RP_ORIGEM), async (req, res) => {
  try {
    let empresaId = empresaDoPedidoRp(req);
    let rpAtualId = null;
    const turmaId = Number(req.query.turma_id);
    if (Number.isInteger(turmaId) && turmaId > 0) {
      const { empresaId: escopo } = tenantScopeFor(req, { crossTenantRoles: ["assistente_treinamento"] });
      const [[t]] = await pool.query(
        `SELECT id, empresa_id, cliente, rp_id FROM treinamentos WHERE id = ?${escopo ? " AND empresa_id = ?" : ""}`,
        escopo ? [turmaId, escopo] : [turmaId]
      );
      if (!t || !usuarioTemAcessoAoCliente(req, t.cliente)) return res.status(404).json({ ok: false, message: "Turma não encontrada" });
      empresaId = t.empresa_id;
      rpAtualId = t.rp_id || null;
    }
    if (!empresaId) return res.json({ ok: true, rps: [], sugestao: null });
    const r = await rpsElegiveis({
      empresaId,
      rpAtualId,
      turma: { cliente: req.query.cliente, tema: req.query.tema, data_inicio: String(req.query.data_inicio || "").slice(0, 10) || null },
      todosClientes: String(req.query.todos_clientes || "") === "1",
    });
    return res.json({ ok: true, ...r });
  } catch (error) {
    console.error("[treinamentos] rps-elegiveis:", error.message);
    return res.status(500).json({ ok: false, message: "Erro ao listar as RPs" });
  }
});

// Sugestões para as turmas de Avaliação Técnica que ainda não têm RP (revisão antes de gravar).
app.get("/api/treinamentos/vincular-rp-sugestoes", authRequired, authorizeRoles(...PERFIS_RP_ORIGEM), async (req, res) => {
  try {
    const { empresaId } = tenantScopeFor(req, { crossTenantRoles: ["assistente_treinamento"] });
    const lista = await sugestoesEmLote({ empresaId });
    const visiveis = lista.filter((x) => usuarioTemAcessoAoCliente(req, x.turma.cliente));
    return res.json({ ok: true, sugestoes: visiveis });
  } catch (error) {
    console.error("[treinamentos] vincular-rp-sugestoes:", error.message);
    return res.status(500).json({ ok: false, message: "Erro ao buscar as sugestões" });
  }
});

// Grava os vínculos confirmados: { vinculos: [{ turma_id, rp_id }] } (máx. 100). Só preenche turma sem RP.
app.post("/api/treinamentos/vincular-rp", authRequired, authorizeRoles(...PERFIS_RP_ORIGEM), async (req, res) => {
  try {
    const lista = Array.isArray(req.body?.vinculos) ? req.body.vinculos : [];
    if (!lista.length) return res.status(400).json({ ok: false, message: "Nenhum vínculo informado." });
    if (lista.length > 100) return res.status(400).json({ ok: false, message: "Envie no máximo 100 vínculos por vez." });
    const { empresaId: escopo } = tenantScopeFor(req, { crossTenantRoles: ["assistente_treinamento"] });
    const vinculadas = [];
    const ignoradas = [];
    for (const v of lista) {
      const turmaId = Number(v?.turma_id);
      const rpId = Number(v?.rp_id);
      if (!Number.isInteger(turmaId) || !Number.isInteger(rpId) || turmaId <= 0 || rpId <= 0) {
        ignoradas.push({ turma_id: v?.turma_id ?? null, motivo: "Dados inválidos." });
        continue;
      }
      const [[t]] = await pool.query(
        `SELECT id, empresa_id, tema, cliente, subtipo, rp_id FROM treinamentos WHERE id = ?${escopo ? " AND empresa_id = ?" : ""}`,
        escopo ? [turmaId, escopo] : [turmaId]
      );
      if (!t || !usuarioTemAcessoAoCliente(req, t.cliente)) { ignoradas.push({ turma_id: turmaId, motivo: "Turma não encontrada." }); continue; }
      if (t.rp_id) { ignoradas.push({ turma_id: turmaId, motivo: "A turma já tem RP de origem." }); continue; }
      if (!(await ehSubtipoAvaliacaoTecnica(t.subtipo))) { ignoradas.push({ turma_id: turmaId, motivo: "A turma não é de Avaliação Técnica." }); continue; }
      try {
        await validarRpDaTurma(rpId, t.empresa_id);
      } catch (e) {
        ignoradas.push({ turma_id: turmaId, motivo: e.message });
        continue;
      }
      await pool.query(`UPDATE treinamentos SET rp_id = ? WHERE id = ? AND empresa_id = ?`, [rpId, turmaId, t.empresa_id]);
      vinculadas.push({ turma_id: turmaId, rp_id: rpId });
      registrarAuditoria({
        usuario: req.user, acao: "editar", entidade: "treinamento", entidadeId: turmaId,
        resumo: `${req.user?.nome || "Alguém"} vinculou a RP #${rpId} como origem da turma "${t.tema || "?"}" (${t.cliente || "?"})`,
        ip: req.ip,
      });
    }
    return res.json({ ok: true, vinculadas: vinculadas.length, ignoradas });
  } catch (error) {
    console.error("[treinamentos] vincular-rp:", error.message);
    return res.status(500).json({ ok: false, message: "Erro ao gravar os vínculos" });
  }
});

app.use(
  "/api/treinamentos",
  createCrudRouter({
    multiTenant: true, // Sprint 1
    // Decisão 12 — Assistente de Treinamento enxerga/edita turmas de
    // qualquer tenant nesta tela (ver entityCrud.js, empresaIdEfetivo, e
    // lib/tenantScope.js para a razão de isso não estar no clientMiddleware).
    crossTenantRoles: ["assistente_treinamento"],
    beforeWrite: sanitizarEscritaTreinamento,
    afterWrite: ({ id, data }) => gerarCronogramaAutomatico({ id, data }), // decisão 21
    table: "treinamentos",
    // Pacote 3 (acesso restrito por cliente, generalizar): até aqui, o
    // recorte por cliente da listagem de turmas era feito só no frontend
    // (a tela escondia as turmas de outro cliente, mas a API sempre
    // devolvia todas as turmas do tenant para qualquer perfil autorizado a
    // listar, inclusive treinando) — "filtro de conveniência", não controle
    // de acesso real. Agora o próprio backend recorta: gestor (coordenador/
    // supervisor/superintendente) continua vendo tudo; instrutor/treinando
    // só veem turmas do(s) próprio(s) cliente(s), ou sem essa restrição
    // quando o usuário não tem cliente vinculado (comportamento anterior
    // preservado para essas contas).
    // Decisão 12: o recorte por cliente abaixo é para instrutor/treinando
    // (isGestor()==false) verem só as turmas do(s) próprio(s) cliente(s) —
    // não pode se aplicar à Assistente de Treinamento, cujo objetivo nesta
    // tela é justamente enxergar turmas de qualquer cliente/tenant. Ela não
    // é gestora (isGestor()==false também pra ela), então sem esta exceção
    // explícita cairia no mesmo filtro por padrão SE algum dia seu cadastro
    // ganhar um valor em `cliente` (hoje fica sem restrição só porque o
    // campo está vazio — não é seguro depender disso). Resolvido aqui, não
    // em filtroClientesSQL/isGestor, para não afetar outras telas que usam
    // as mesmas funções (mesma razão de tenantScopeFor nunca entrar no
    // clientMiddleware — ver lib/tenantScope.js).
    listFiltro: (req) =>
      ["assistente_treinamento", "analista_conteudo"].includes(String(req.user?.perfil || "").toLowerCase())
        ? null
        : filtroClientesSQL(req, "cliente"),
    fields: [
      "tema",
      "cliente",
      "instrutor",
      "carga_horaria",
      "participantes",
      "participantes_previstos",
      "participantes_presentes",
      "concluidos",
      "publico",
      "status",
      "descricao",
      "data",
      "data_inicio",
      "data_fim",
      "turma",
      "supervisor",
      "necessidade_id",
      // Pacote Salas/Assistente/CPF/Horas/Farol MPT (15/09/2026): campos
      // novos do agendamento de sala e do cronograma automático (decisões
      // 1, 17, 20). Sem isso o beforeWrite (sanitizarEscritaTreinamento)
      // recebe os valores em `dados`, mas o createCrudRouter genérico só
      // grava colunas que estão listadas aqui.
      "hora_inicio",
      "hora_fim",
      "sala_id",
      "sala_outro_local",
      "subtipo",
      "rp_id", // RP de origem (27/10/2026; qualquer subtipo desde 17/11/2026); validado em sanitizarEscritaTreinamento
      "modalidade", // online | presencial (04/11/2026) — campo de verdade; normalizado em sanitizarEscritaTreinamento
    ],
    orderBy: "id DESC",
    listMiddlewares: [authRequired, authorizeRoles("coordenador", "supervisor", "instrutor", "treinando", "assistente_treinamento", "analista_conteudo")],
    // 30/12/2026: o analista de conteúdo também cria turma (já edita e gere participantes/aulas/presença). A assistente continua sem criar (decisão 12).
    createMiddlewares: [authRequired, authorizeRoles("coordenador", "supervisor", "instrutor", "analista_conteudo")],
    updateMiddlewares: [authRequired, authorizeRoles("coordenador", "supervisor", "instrutor", "assistente_treinamento", "analista_conteudo")],
    deleteMiddlewares: [authRequired, authorizeRoles("coordenador")],
    auditoria: {
      entidade: "treinamento",
      resumoCriar: (dados) => `Criou o treinamento "${dados.tema || "?"}" (${dados.cliente || "?"})`,
      resumoEditar: (antes, depois) => `Editou o treinamento "${antes?.tema || "?"}" (${antes?.cliente || "?"})`,
    },
  })
);

app.get(
  "/api/treinamentos/:id",
  authRequired,
  authorizeRoles("coordenador", "supervisor", "instrutor", "assistente_treinamento", "treinando", "analista_conteudo"),
  async (req, res) => {
    try {
      const { id } = req.params;

      // 19/10/2026: o treinando vê o treinamento e o cliente da turma em que PARTICIPA (cabeçalho
      // das abas Avaliações/NPS), só com os campos de identificação — nada de gestão
      // (participantes previstos, supervisor, sala, status etc.). Turma em que ele não está = 404.
      if (String(req.user?.perfil || "").toLowerCase() === "treinando") {
        const nomeUsuario = String(req.user?.nome || "").trim();
        const pessoaId = await pessoaIdDoUsuario(req.user?.id);
        const condTp = condicaoIdentidade("tp", "nome", pessoaId, nomeUsuario);
        const [minha] = await pool.query(
          `SELECT t.id, t.tema, t.cliente, t.instrutor, t.carga_horaria, t.data, t.data_inicio, t.data_fim
             FROM treinamentos t
             INNER JOIN treinamento_participantes tp ON tp.treinamento_id = t.id AND ${condTp.sql}
            WHERE t.id = ?${req.empresaId ? " AND t.empresa_id = ?" : ""}
            LIMIT 1`,
          [...condTp.params, id, ...(req.empresaId ? [req.empresaId] : [])]
        );
        if (!minha.length) return res.status(404).json({ ok: false, message: "Treinamento não encontrado" });
        return res.json(minha[0]);
      }

      // Fase 4 (isolamento multi-tenant): esta rota era a única do CRUD de
      // treinamentos sem checagem de empresa_id — qualquer coordenador/
      // supervisor/instrutor conseguia ler o detalhe de um treinamento de
      // outra empresa só sabendo o id. Corrigido para exigir o mesmo tenant,
      // igual ao DELETE /api/treinamentos/:id logo abaixo.
      // Decisão 12: Assistente de Treinamento enxerga o detalhe de qualquer
      // tenant (mesma exceção usada no restante das telas dela).
      const { empresaId: empresaIdEfetivo } = tenantScopeFor(req, {
        crossTenantRoles: ["assistente_treinamento"],
      });
      const tenantCheck = empresaIdEfetivo ? " AND empresa_id = ?" : "";
      const params = empresaIdEfetivo ? [id, empresaIdEfetivo] : [id];

      const [rows] = await pool.query(
        `
        SELECT
          id,
          tema,
          cliente,
          instrutor,
          carga_horaria,
          participantes,
          participantes_previstos,
          participantes_presentes,
          concluidos,
          publico,
          status,
          descricao,
          data,
          data_inicio,
          data_fim,
          turma,
          supervisor,
          necessidade_id,
          hora_inicio,
          hora_fim,
          sala_id,
          sala_outro_local,
          subtipo,
          empresa_id,
          rp_id,
          modalidade
        FROM treinamentos
        WHERE id = ?${tenantCheck}
        LIMIT 1
        `,
        params
      );

      // Acesso restrito por cliente (varredura 16/10/2026): o detalhe também respeita o cliente do usuário.
      if (!rows.length || !usuarioTemAcessoAoCliente(req, rows[0].cliente)) {
        return res.status(404).json({
          ok: false,
          message: "Treinamento não encontrado",
        });
      }

      // RP de origem (27/10/2026): dados da RP para o cabeçalho da turma (perfis que enxergam o R&S da turma).
      const resposta = { ...rows[0] };
      if (resposta.rp_id && ["coordenador", "supervisor", "instrutor", "assistente_treinamento"].includes(String(req.user?.perfil || "").toLowerCase())) {
        resposta.rp_origem = await rpDaTurma(resposta.rp_id, resposta.empresa_id);
      }
      return res.json(resposta);
    } catch (error) {
      console.error("[index]", error.message || error);
      return res.status(500).json({
        ok: false,
        message: "Erro ao buscar treinamento"});
    }
  }
);

app.get(
  "/api/treinamentos/:id/participantes",
  authRequired,
  authorizeRoles("coordenador", "supervisor", "instrutor", "treinando", "assistente_treinamento", "analista_conteudo"),
  getParticipantesByTreinamento
);

// Instrutores adicionais da turma (TBT, 22/10/2026) — ver controllers/instrutoresTurmaController.js
app.get(
  "/api/treinamentos-instrutores",
  authRequired,
  authorizeRoles("coordenador", "supervisor", "instrutor", "assistente_treinamento", "analista_conteudo"),
  instrutoresTurmaCtrl.mapa
);
app.get(
  "/api/treinamentos/:id/instrutores",
  authRequired,
  authorizeRoles("coordenador", "supervisor", "instrutor", "assistente_treinamento", "analista_conteudo"),
  instrutoresTurmaCtrl.obter
);
app.put(
  "/api/treinamentos/:id/instrutores",
  authRequired,
  authorizeRoles("coordenador", "supervisor", "instrutor", "assistente_treinamento", "analista_conteudo"),
  instrutoresTurmaCtrl.salvar
);

// FIX: rota POST que o frontend chama ao adicionar participante manualmente.
// A função createParticipanteTreinamento existia no controller e no module.exports,
// mas nunca havia sido importada nem registrada — causando Erro 404 na tela de participantes.
app.get(
  "/api/treinamentos/:id/pessoas-cadastradas",
  authRequired,
  authorizeRoles("coordenador", "supervisor", "instrutor", "assistente_treinamento", "analista_conteudo"),
  buscarPessoasParaTurma
);

app.post(
  "/api/treinamentos/:id/participantes",
  authRequired,
  authorizeRoles("coordenador", "supervisor", "instrutor", "assistente_treinamento", "analista_conteudo"),
  createParticipanteTreinamento
);

app.post(
  "/api/treinamentos/importar-participantes",
  authRequired,
  authorizeRoles("coordenador", "supervisor", "instrutor", "assistente_treinamento", "analista_conteudo"),
  comUploadTratado(upload.single("arquivo")),
  importarParticipantesExcel
);

// Pedido do Ramon (29/09/2026): "Excel base para importação dos treinandos
// nas turmas" — modelo pronto pra baixar, já com Cliente/Turma/Supervisor
// desta turma preenchidos (ver baixarModeloImportacaoParticipantes).
app.get(
  "/api/treinamentos/:id/modelo-importacao-participantes",
  authRequired,
  authorizeRoles("coordenador", "supervisor", "instrutor", "assistente_treinamento", "analista_conteudo"),
  baixarModeloImportacaoParticipantes
);

app.get(
  "/api/treinamentos/:id/exportar-primeira-aula",
  authRequired,
  authorizeRoles("coordenador", "supervisor", "instrutor", "assistente_treinamento", "analista_conteudo"),
  exportarPrimeiraAula
);

app.post(
  "/api/treinamentos/salvar-chamada",
  authRequired,
  authorizeRoles("coordenador", "supervisor", "instrutor", "assistente_treinamento", "analista_conteudo"),
  salvarChamadaParticipantes
);

app.delete(
  "/api/treinamentos/participantes/:id",
  authRequired,
  authorizeRoles("coordenador", "supervisor", "instrutor", "assistente_treinamento", "analista_conteudo"),
  deleteParticipanteTreinamento
);

// 11/11/2026 — Desistência do candidato (turma de Avaliação Técnica): sai da conta, fica no histórico.
app.post(
  "/api/treinamentos/participantes/:id/desistencia",
  authRequired,
  authorizeRoles("coordenador", "supervisor", "instrutor", "assistente_treinamento", "analista_conteudo"),
  registrarDesistencia
);

app.delete(
  "/api/treinamentos/participantes/:id/desistencia",
  authRequired,
  authorizeRoles("coordenador", "supervisor", "instrutor", "assistente_treinamento", "analista_conteudo"),
  desfazerDesistencia
);

app.post(
  "/api/treinamentos/participantes/excluir-lote",
  authRequired,
  authorizeRoles("coordenador", "supervisor", "instrutor", "assistente_treinamento", "analista_conteudo"),
  deleteParticipantesTreinamentoBulk
);

app.get(
  "/api/turma-aulas",
  authRequired,
  authorizeRoles("coordenador", "supervisor", "instrutor", "assistente_treinamento", "analista_conteudo"),
  listTurmaAulas
);

app.get(
  "/api/turma-aulas/resumo/:treinamento_id",
  authRequired,
  authorizeRoles("coordenador", "supervisor", "instrutor", "assistente_treinamento", "analista_conteudo"),
  getResumoTurmaAulas
);

app.get(
  "/api/turma-aulas/:id",
  authRequired,
  authorizeRoles("coordenador", "supervisor", "instrutor", "assistente_treinamento", "analista_conteudo"),
  getTurmaAulaById
);

app.post(
  "/api/turma-aulas",
  authRequired,
  authorizeRoles("coordenador", "supervisor", "instrutor", "assistente_treinamento", "analista_conteudo"),
  createTurmaAula
);

app.put(
  "/api/turma-aulas/:id",
  authRequired,
  authorizeRoles("coordenador", "supervisor", "instrutor", "assistente_treinamento", "analista_conteudo"),
  updateTurmaAula
);

app.delete(
  "/api/turma-aulas/:id",
  authRequired,
  authorizeRoles("coordenador", "supervisor", "instrutor", "assistente_treinamento", "analista_conteudo"),
  deleteTurmaAula
);

app.post(
  "/api/turma-aulas/gerar-cronograma",
  authRequired,
  authorizeRoles("coordenador", "supervisor", "instrutor", "assistente_treinamento", "analista_conteudo"),
  gerarCronogramaTurma
);

app.post(
  "/api/turma-aulas/duplicar",
  authRequired,
  authorizeRoles("coordenador", "supervisor", "instrutor", "assistente_treinamento", "analista_conteudo"),
  duplicarPlanoAulas
);

app.get(
  "/api/presenca-aulas",
  authRequired,
  authorizeRoles("coordenador", "supervisor", "instrutor", "assistente_treinamento", "analista_conteudo"),
  listarPresencaAula
);

app.post(
  "/api/presenca-aulas/inicializar",
  authRequired,
  authorizeRoles("coordenador", "supervisor", "instrutor", "assistente_treinamento", "analista_conteudo"),
  inicializarPresencaAula
);

app.post(
  "/api/presenca-aulas/salvar",
  authRequired,
  authorizeRoles("coordenador", "supervisor", "instrutor", "assistente_treinamento", "analista_conteudo"),
  salvarPresencaAula
);

app.get(
  "/api/presenca-aulas/resumo/:turma_aula_id",
  authRequired,
  authorizeRoles("coordenador", "supervisor", "instrutor", "assistente_treinamento", "analista_conteudo"),
  resumoPresencaAula
);

// Pacote Salas/Assistente/CPF/Horas/Farol MPT (15/09/2026) — decisões 1-9 e
// 13. Catálogo de salas é global (sem empresa_id, por design — ver
// salasController.js/salaConflitoService.js): qualquer perfil autorizado
// enxerga a mesma lista de salas de todos os tenants, e a checagem de
// conflito de horário também é sempre cross-tenant. Decisão 13: cadastro/
// edição/desativação de sala é só Super Admin (bypass automático do
// authorizeRoles) e a Assistente de Treinamento — coordenador (e os demais
// perfis que criam/editam turma) só CONSULTA o catálogo, pra escolher sala
// no formulário; não administra.
app.get(
  "/api/salas",
  authRequired,
  authorizeRoles("coordenador", "supervisor", "instrutor", "assistente_treinamento", "analista_conteudo"),
  listarSalas
);

app.get(
  "/api/salas/disponibilidade",
  authRequired,
  authorizeRoles("coordenador", "supervisor", "instrutor", "assistente_treinamento", "analista_conteudo"),
  disponibilidadeSalas
);

// Agenda das salas e bloqueios sem turma (04/11/2026). Leitura para quem já consulta o catálogo
// (mais superintendente); bloquear/cancelar bloqueio é de quem administra o catálogo.
// Salas por ambiente (17/11/2026): a coordenação escolhe quais salas do catálogo o ambiente usa.
app.put(
  "/api/salas/:id/ambiente",
  authRequired,
  authorizeRoles("coordenador", "assistente_treinamento"),
  definirSalaNoAmbiente
);

app.get(
  "/api/salas/agenda",
  authRequired,
  authorizeRoles("coordenador", "supervisor", "instrutor", "assistente_treinamento", "analista_conteudo", "superintendente"),
  agendaDasSalas
);
app.post(
  "/api/salas/bloqueios",
  authRequired,
  authorizeRoles("coordenador", "assistente_treinamento"),
  criarBloqueio
);
app.delete(
  "/api/salas/bloqueios/:id",
  authRequired,
  authorizeRoles("coordenador", "assistente_treinamento"),
  cancelarBloqueio
);

// Decisão 13 revista (ajuste pós-entrega, 15/09/2026): originalmente só a
// Assistente de Treinamento administrava o catálogo de salas; Ramon (que
// usa o sistema como Coordenador) relatou não conseguir editar o nome de
// uma sala — o Coordenador estava mesmo travado, propositalmente, mas na
// prática é ele quem cadastra/ajusta o catálogo no dia a dia. Liberado
// também para Coordenador, mesmo padrão adotado para Subtipos logo abaixo.
app.post(
  "/api/salas",
  authRequired,
  authorizeRoles("coordenador", "assistente_treinamento"),
  criarSala
);

app.put(
  "/api/salas/:id",
  authRequired,
  authorizeRoles("coordenador", "assistente_treinamento"),
  atualizarSala
);

app.delete(
  "/api/salas/:id",
  authRequired,
  authorizeRoles("coordenador", "assistente_treinamento"),
  desativarSala
);

// Ajuste pós-entrega do Pacote Salas (15/09/2026): catálogo de subtipo/
// subdivisão, editável por quem usa (Ramon pediu — antes era lista fixa no
// código). Leitura liberada pra todo mundo que preenche subtipo em algum
// formulário (Treinamentos, Ações de Desenvolvimento); administração
// (criar/editar/desativar) fica com Coordenador e Assistente de Treinamento
// (Super Admin sempre passa pelo bypass automático do authorizeRoles) —
// mesmo padrão de Salas depois da revisão da decisão 13 acima.
app.get(
  "/api/subtipos",
  authRequired,
  // "metodologia" lê o catálogo para o formulário de Ações do Mapa de
  // Desenvolvimento (antes esse formulário usava uma lista fixa no código).
  authorizeRoles("coordenador", "supervisor", "instrutor", "assistente_treinamento", "analista_conteudo", "metodologia"),
  listarSubtipos
);

app.post(
  "/api/subtipos",
  authRequired,
  authorizeRoles("coordenador", "assistente_treinamento"),
  criarSubtipo
);

app.put(
  "/api/subtipos/:id",
  authRequired,
  authorizeRoles("coordenador", "assistente_treinamento"),
  atualizarSubtipo
);

app.delete(
  "/api/subtipos/:id",
  authRequired,
  authorizeRoles("coordenador", "assistente_treinamento"),
  desativarSubtipo
);

// Decisões 14/16/19: Presença Nominal / Reembolso de Transporte — restrito a
// quem pode ver CPF (coordenador e a Assistente; super_admin sempre passa
// pelo bypass do authorizeRoles). O controller filtra por tenant salvo para
// a Assistente (crossTenantRoles interno), e audita toda visualização/
// exportação via registrarAuditoria.
app.get(
  "/api/reembolso-transporte/turmas",
  authRequired,
  authorizeRoles("coordenador", "assistente_treinamento"),
  listarTurmasAvaliacaoTecnica
);

app.get(
  "/api/reembolso-transporte/:treinamento_id",
  authRequired,
  authorizeRoles("coordenador", "assistente_treinamento"),
  obterListaNominal
);

app.get(
  "/api/reembolso-transporte/:treinamento_id/exportar",
  authRequired,
  authorizeRoles("coordenador", "assistente_treinamento"),
  exportarListaNominal
);

// Ajuste 15/09/2026 (tarde): dados bancários/PIX por CPF, usados na
// planilha de VT no modelo do financeiro — ver reembolsoTransporteController.js.
app.put(
  "/api/reembolso-transporte/:treinamento_id/dados-bancarios",
  authRequired,
  authorizeRoles("coordenador", "assistente_treinamento"),
  salvarDadosBancarios
);
}

module.exports = { registrar };
