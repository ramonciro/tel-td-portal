const pool = require("../lib/db");
const { getResumoPresenca } = require("../services/presencaResolver");
const { tenantScopeFor } = require("../lib/tenantScope");
const { modalidadeDaTurma } = require("../lib/modalidade");
const { npsUnificadoSql } = require("../lib/npsFonte");
const { mapaAdicionais, adicionaisDisponiveis, todosOsInstrutores } = require("../lib/instrutoresTurma");
const { criarOpcoes, chaveNome, melhorRotulo } = require("../lib/nomesPessoas");

// Pacote Superintendente (24/09/2026): o Dashboard é leitura pura (nenhum
// endpoint deste arquivo grava nada) — cross-tenant liberado por inteiro
// para a superintendente, nos 3 pontos que hoje leem req.empresaId
// diretamente: o filtro principal de turmas (buildFiltroTreinamentos), o
// resumo de presença (que este arquivo busca direto do resolver, sem passar
// por presencaResumoController.js) e o bloco "Oceano".
const CROSS_TENANT_ROLES = ["superintendente"];

function parseHorasTexto(valor) {
  if (valor === null || valor === undefined || valor === "") return 0;
  const texto = String(valor).toLowerCase().replace(",", ".").trim();
  const match = texto.match(/(\d+(\.\d+)?)/);
  return match ? Number(match[1]) || 0 : 0;
}

function n(value) {
  return Number(value || 0);
}

function parseModalidadeFromDescricao(descricao) {
  const text = String(descricao || "");
  const match = text.match(/\[modalidade:([^\]]+)\]/i);
  const modalidade = String(match?.[1] || "").trim().toLowerCase();
  if (["presencial", "online"].includes(modalidade)) return modalidade;
  return "";
}

function normalizeStatus(value) {
  const status = String(value || "").trim().toLowerCase();
  if (["concluido", "concluida", "concluído", "concluída", "finalizado", "finalizada"].includes(status)) return "concluido";
  if (["em_andamento", "em andamento", "andamento"].includes(status)) return "em_andamento";
  if (["cancelado", "cancelada"].includes(status)) return "cancelado";
  return "planejado";
}

// Ajuste pós-entrega do Pacote Salas (15/09/2026): Ramon pediu para revisar
// como Início e Dashboard leem o status das turmas. Achado aqui: o filtro de
// "Status" do Dashboard (e a lista de opções do próprio filtro) comparava
// direto com a coluna crua `treinamentos.status` — que ninguém atualiza
// sozinha quando o cronograma avança (decisão "cronograma sempre") — em vez
// de usar a mesma fonte que a tabela "Turmas recentes" já exibia
// (resolverStatusTurma, via getResumoPresenca — a mesma usada por
// Treinamentos/Presenças). Resultado prático: filtrar por "Em andamento"
// podia não trazer uma turma que estava, de fato, em andamento (só que com a
// coluna crua ainda em "planejado"), e a lista de opções nunca oferecia
// "Chamada pendente" como filtro. Esta função centraliza o cálculo do status
// "de verdade" de uma turma (sempre em Title Case), usada tanto para filtrar
// quanto para exibir — nunca mais as duas coisas divergem.
function statusCanonicoDaTurma(row, resumoPresencaPorId) {
  const resumo = resumoPresencaPorId.get(Number(row.id));
  if (resumo?.status_turma) return resumo.status_turma;
  const bruto = normalizeStatus(row.status);
  if (bruto === "concluido") return "Concluída";
  if (bruto === "em_andamento") return "Em andamento";
  if (bruto === "cancelado") return "Cancelada";
  return "Planejada";
}

// ---------------------------------------------------------------------------
// resolvePresenca: fonte ÚNICA de verdade para presença de um treinamento.
//
// Antes, cada bloco do dashboard (KPI geral, ranking por cliente, ranking por
// instrutor) calculava "quantos treinados / quantos presentes" de um jeito
// diferente, e todos usavam `treinamento_participantes.status_presenca` — um
// campo ÚNICO que é SOBRESCRITO a cada chamada salva. Isso fazia o dashboard
// refletir só o status do ÚLTIMO dia de chamada, não a presença real ao longo
// do treinamento inteiro.
//
// Esta função agora delega 100% ao resolver compartilhado
// (backend/src/services/presencaResolver.js), que já decide cronograma vs.
// legado vs. snapshot e classifica cada participante (nível "pessoa", não
// "registro") de forma idêntica em todo o app. O Dashboard não mantém mais
// nenhuma lógica de presença própria — antes disso, os campos hist_*/snap_*
// calculados aqui dentro (nível REGISTRO) eram somados junto com os campos
// de cronograma (nível PESSOA) da mesma forma, o que misturava "quantidade
// de dias de chamada" com "quantidade de pessoas" na mesma métrica e gerava
// taxas de presença sem sentido (ex.: 200%+ em turmas multi-dia).
//
// Regra de negócio adotada (mesma usada na Frequência Individual):
//  - "presente" e "ausente" entram no cálculo da taxa de presença.
//  - "justificado" (falta aprovada) e "pendente" (chamada ainda não feita)
//    NÃO contam contra a taxa de presença — mas "pendente" ainda conta
//    contra a taxa de conclusão de chamada.
// ---------------------------------------------------------------------------
function resolvePresenca(resumo) {
  const diasPresente = n(resumo?.presentes_pessoas);
  const diasAusente = n(resumo?.ausentes_pessoas);
  const diasJustificado = n(resumo?.justificados_pessoas);
  const diasPendente = n(resumo?.pendentes_pessoas);
  const baseParticipantes = n(resumo?.treinandos_confirmados);
  const diasRegistrados = diasPresente + diasAusente + diasJustificado + diasPendente;

  const denomPresenca = diasPresente + diasAusente;

  return {
    baseParticipantes,
    diasRegistrados,
    diasPresente,
    diasAusente,
    diasJustificado,
    diasPendente,
    taxaPresenca: denomPresenca > 0 ? Math.round((diasPresente / denomPresenca) * 100) : 0,
  };
}

// Monta as condições de filtro (tenant + filtros da tela) a partir da
// querystring — extraído para ser reaproveitado tanto pelo carregamento
// normal do Dashboard quanto pela exportação em Excel, que precisa do
// MESMO recorte de dados que o coordenador está vendo na tela.
function buildFiltroTreinamentos(req, comAdicionais = false) {
  const query = req.query || {};
  const conditions = [];
  const params = [];

  // Isolamento por tenant: sem este filtro, o dashboard somava turmas,
  // participantes, presenças e NPS de TODAS as empresas na mesma tela —
  // era o vazamento mais visível do sistema. empresaId nulo (super_admin,
  // superintendente — Pacote Superintendente, 24/09/2026 — ou usuário legado
  // sem empresa atribuída) mantém o comportamento antigo de ver tudo.
  const { empresaId } = tenantScopeFor(req, { crossTenantRoles: CROSS_TENANT_ROLES });
  if (empresaId) {
    conditions.push("t.empresa_id = ?");
    params.push(empresaId);
  }

  if (query.cliente) {
    conditions.push("t.cliente = ?");
    params.push(query.cliente);
  }

  if (query.instrutor) {
    // TBT: o instrutor também enxerga as turmas em que é adicional.
    if (comAdicionais) {
      conditions.push("(t.instrutor = ? OR EXISTS (SELECT 1 FROM treinamento_instrutores ti WHERE ti.treinamento_id = t.id AND ti.instrutor = ?))");
      params.push(query.instrutor, query.instrutor);
    } else {
      conditions.push("t.instrutor = ?");
      params.push(query.instrutor);
    }
  }

  // Status saiu do WHERE do SQL (ver statusCanonicoDaTurma acima) — agora é
  // filtrado em memória em carregarTurmasEnriquecidas, depois que o resumo de
  // presença/cronograma está disponível, no mesmo padrão já usado para
  // modalidade logo abaixo.

  if (query.supervisor) {
    conditions.push("t.supervisor = ?");
    params.push(query.supervisor);
  }

  // Subtipo (subdivisão) da turma — mesmo campo usado na comprovação de horas
  // e no Mapa de Desenvolvimento. Vale também para o Excel exportado, que usa
  // este mesmo construtor de filtro.
  if (query.subtipo) {
    conditions.push("t.subtipo = ?");
    params.push(query.subtipo);
  }

  // Período = turmas que TOCAM a janela (04/11/2026). Antes só entravam as que
  // começavam E terminavam dentro dela — com os atalhos "hoje" e "semana", uma
  // turma de vários dias em andamento ficava de fora. Aqui, "De" exige que a
  // turma termine em/depois dessa data; "Até" exige que comece em/antes dela.
  if (query.data_inicio) {
    conditions.push("DATE(COALESCE(t.data_fim, t.data_inicio, t.data)) >= ?");
    params.push(query.data_inicio);
  }

  if (query.data_fim) {
    conditions.push("DATE(COALESCE(t.data_inicio, t.data)) <= ?");
    params.push(query.data_fim);
  }

  return {
    conditions,
    params,
    whereSql: conditions.length ? `WHERE ${conditions.join(" AND ")}` : "",
  };
}

// Opções do filtro de subtipo: os subtipos que existem de fato nas turmas do
// tenant (não do recorte já filtrado — senão escolher um subtipo faria os
// outros sumirem da lista). Falha silenciosa: sem a coluna, o filtro só some.
async function listarSubtiposDoRecorte(req) {
  try {
    const { empresaId } = tenantScopeFor(req, { crossTenantRoles: CROSS_TENANT_ROLES });
    const [rows] = await pool.query(
      `SELECT DISTINCT t.subtipo AS subtipo FROM treinamentos t
        WHERE t.subtipo IS NOT NULL AND t.subtipo <> ''${empresaId ? " AND t.empresa_id = ?" : ""}
        ORDER BY t.subtipo`,
      empresaId ? [empresaId] : []
    );
    return rows.map((r) => r.subtipo).filter(Boolean);
  } catch (e) {
    return [];
  }
}

// Carrega e enriquece as turmas do recorte atual (filtros + tenant) com a
// presença resolvida — mesma lógica usada tanto pelos KPIs do Dashboard
// quanto pela exportação em Excel, para as duas nunca divergirem sobre quais
// turmas entram no recorte.
async function carregarTurmasEnriquecidas(req) {
  const query = req.query || {};
  // colunas fixas — sem SHOW COLUMNS em cada request
  // Participantes da turma = ativos da lista (turma sem lista usa a estimativa do cadastro). A lista já entra na consulta
  // por LEFT JOIN só com os ativos, então basta contar — nunca ler o número gravado, que ficava velho (auditoria 16/11/2026).
  const participantCountExpr = "(CASE WHEN COUNT(DISTINCT tp.id) > 0 THEN COUNT(DISTINCT tp.id) ELSE COALESCE(t.participantes, 0) END)";
  const participantGroupExpr = "COALESCE(t.participantes, 0)";
  const dateOrderExpr = "COALESCE(t.data_inicio, t.data)";

  const comAdicionais = await adicionaisDisponiveis();
  const { params, whereSql } = buildFiltroTreinamentos(req, comAdicionais);

  // query completa: inclui histórico real de presença (tabela `presencas`) e supervisor
  // se alguma coluna não existir no ambiente, cai para a query simplificada
  //
  // FIX (achado no teste pós-Pacote 2, em produção): as colunas hist.* vinham
  // de uma subquery (derived table) sem chave primária conhecida pelo MySQL,
  // então o modo sql_mode=ONLY_FULL_GROUP_BY do MySQL de produção (o
  // MariaDB local usado nos testes não tem esse modo ativo, por isso isso
  // nunca apareceu antes) rejeitava a query original por elas não estarem no
  // GROUP BY — SEMPRE caindo no fallback abaixo. Efeito prático: o filtro de
  // "Supervisor" do Dashboard ficava sempre vazio (a query de fallback grava
  // supervisor como '' fixo), e os campos hist_* (histórico real de presença)
  // nunca chegavam a ser usados. Adicionar as colunas hist.* ao GROUP BY não
  // muda nenhum resultado (elas já são 1 valor por treinamento_id, vindas de
  // uma subquery que já agrupa por treinamento_id) — só satisfaz a checagem
  // do MySQL.
  let baseRows;
    try {
      const [rows] = await pool.query(
        `SELECT
          t.id, t.tema, t.cliente, t.instrutor,
          COALESCE(t.supervisor, '') AS supervisor,
          t.descricao, t.modalidade, t.status, t.data, t.data_inicio, t.data_fim,
          t.carga_horaria,
          ${participantCountExpr} AS participantes_previstos,

          -- roster: participantes cadastrados no treinamento
          COUNT(DISTINCT tp.id) AS roster_total,

          -- snapshot: status da ÚLTIMA chamada por participante (usado só como fallback,
          -- quando o treinamento não tem nenhum histórico de chamada em presencas)
          COALESCE(SUM(CASE WHEN LOWER(TRIM(tp.status_presenca)) = 'presente' THEN 1 ELSE 0 END), 0) AS snap_presentes,
          COALESCE(SUM(CASE WHEN LOWER(TRIM(tp.status_presenca)) = 'ausente' THEN 1 ELSE 0 END), 0) AS snap_ausentes,
          COALESCE(SUM(CASE WHEN LOWER(TRIM(tp.status_presenca)) = 'justificado' THEN 1 ELSE 0 END), 0) AS snap_justificados,
          COALESCE(SUM(CASE WHEN tp.id IS NOT NULL AND (tp.status_presenca IS NULL OR TRIM(tp.status_presenca) = '' OR LOWER(TRIM(tp.status_presenca)) = 'pendente') THEN 1 ELSE 0 END), 0) AS snap_pendentes,

          -- histórico real: agregado de TODAS as chamadas diárias já feitas (tabela presencas)
          -- esta é a fonte PREFERIDA de presença, pois preserva o dia a dia
          COALESCE(hist.dias, 0) AS hist_dias,
          COALESCE(hist.presentes, 0) AS hist_presentes,
          COALESCE(hist.ausentes, 0) AS hist_ausentes,
          COALESCE(hist.justificados, 0) AS hist_justificados,
          COALESCE(hist.pendentes, 0) AS hist_pendentes,
          COALESCE(hist.participantes_distintos, 0) AS hist_participantes_distintos
        FROM treinamentos t
        LEFT JOIN treinamento_participantes tp ON tp.treinamento_id = t.id AND tp.desistencia_em IS NULL
        LEFT JOIN (
          SELECT
            treinamento_id,
            COUNT(*) AS dias,
            SUM(CASE WHEN LOWER(TRIM(COALESCE(status, ''))) = 'presente' THEN 1 ELSE 0 END) AS presentes,
            SUM(CASE WHEN LOWER(TRIM(COALESCE(status, ''))) = 'ausente' THEN 1 ELSE 0 END) AS ausentes,
            SUM(CASE WHEN LOWER(TRIM(COALESCE(status, ''))) = 'justificado' THEN 1 ELSE 0 END) AS justificados,
            SUM(CASE WHEN status IS NULL OR TRIM(status) = '' OR LOWER(TRIM(status)) = 'pendente' THEN 1 ELSE 0 END) AS pendentes,
            COUNT(DISTINCT treinando_nome) AS participantes_distintos
          FROM presencas
          GROUP BY treinamento_id
        ) hist ON hist.treinamento_id = t.id
        ${whereSql}
        GROUP BY t.id, t.tema, t.cliente, t.instrutor, t.supervisor,
          t.descricao, t.modalidade, t.status, t.data, t.data_inicio, t.data_fim,
          t.carga_horaria, ${participantGroupExpr},
          hist.dias, hist.presentes, hist.ausentes, hist.justificados,
          hist.pendentes, hist.participantes_distintos
        ORDER BY ${dateOrderExpr} DESC, t.id DESC`,
        params
      );
      baseRows = rows;
    } catch (queryErr) {
      // fallback: query original sem histórico de presencas nem supervisor
      console.warn("[dashboard] query completa falhou, usando fallback:", queryErr.message);
      const [rows] = await pool.query(
        `SELECT
          t.id, t.tema, t.cliente, t.instrutor,
          '' AS supervisor,
          t.descricao, t.modalidade, t.status, t.data, t.data_inicio, t.data_fim,
          t.carga_horaria,
          ${participantCountExpr} AS participantes_previstos,
          COUNT(DISTINCT tp.id) AS roster_total,
          COALESCE(SUM(CASE WHEN LOWER(TRIM(tp.status_presenca)) = 'presente' THEN 1 ELSE 0 END), 0) AS snap_presentes,
          COALESCE(SUM(CASE WHEN LOWER(TRIM(tp.status_presenca)) = 'ausente' THEN 1 ELSE 0 END), 0) AS snap_ausentes,
          COALESCE(SUM(CASE WHEN LOWER(TRIM(tp.status_presenca)) = 'justificado' THEN 1 ELSE 0 END), 0) AS snap_justificados,
          COALESCE(SUM(CASE WHEN tp.id IS NOT NULL AND (tp.status_presenca IS NULL OR TRIM(tp.status_presenca) = '' OR LOWER(TRIM(tp.status_presenca)) = 'pendente') THEN 1 ELSE 0 END), 0) AS snap_pendentes,
          0 AS hist_dias, 0 AS hist_presentes, 0 AS hist_ausentes,
          0 AS hist_justificados, 0 AS hist_pendentes, 0 AS hist_participantes_distintos
        FROM treinamentos t
        LEFT JOIN treinamento_participantes tp ON tp.treinamento_id = t.id AND tp.desistencia_em IS NULL
        ${whereSql}
        GROUP BY t.id, t.tema, t.cliente, t.instrutor,
          t.descricao, t.modalidade, t.status, t.data, t.data_inicio, t.data_fim,
          t.carga_horaria, ${participantGroupExpr}
        ORDER BY ${dateOrderExpr} DESC, t.id DESC`,
        params
      );
      baseRows = rows;
    }

    // presença + status: buscados uma única vez do resolver compartilhado e
    // cruzados por id de treinamento — mesma fonte usada por
    // /api/presenca-resumo (Gestão de Turmas), garantindo que as duas telas
    // nunca mais divirjam sobre a mesma turma. Precisa vir ANTES do filtro de
    // status abaixo, que depende dele.
    let resumoPresencaPorId = new Map();
    try {
      const { empresaId } = tenantScopeFor(req, { crossTenantRoles: CROSS_TENANT_ROLES });
      const resumoPresenca = await getResumoPresenca({ empresaId });
      resumoPresencaPorId = new Map(resumoPresenca.map((item) => [Number(item.id), item]));
    } catch (err) {
      console.warn("[dashboard] resumo de presença indisponível:", err.message);
    }

    // filtro de modalidade (coluna treinamentos.modalidade; marcação da descrição como reserva) e de status (ver
    // statusCanonicoDaTurma acima) feitos em memória — nenhum dos dois é uma
    // coluna diretamente filtrável no SQL acima.
    const filteredRows = baseRows.filter((row) => {
      if (query.modalidade && modalidadeDaTurma(row) !== String(query.modalidade).toLowerCase()) {
        return false;
      }
      if (query.status && statusCanonicoDaTurma(row, resumoPresencaPorId) !== query.status) {
        return false;
      }
      return true;
    });

    // enriquece cada turma com a presença resolvida de forma única (fim das
    // três fórmulas divergentes que existiam entre KPI geral / cliente / instrutor,
    // e agora também com o cronograma como fonte de maior prioridade) e com o
    // status canônico (mesma fonte usada pelo filtro acima, nunca divergem).
    const adicionaisPorTurma = comAdicionais ? await mapaAdicionais(tenantScopeFor(req, { crossTenantRoles: CROSS_TENANT_ROLES }).empresaId) : new Map();
    const enriched = filteredRows.map((row) => ({
      ...row,
      instrutores_adicionais: adicionaisPorTurma.get(Number(row.id)) || [],
      presenca: resolvePresenca(resumoPresencaPorId.get(Number(row.id))),
      status_canonico: statusCanonicoDaTurma(row, resumoPresencaPorId),
    }));

  return { baseRows, filteredRows, enriched, resumoPresencaPorId, adicionaisPorTurma };
}

async function getDashboardTreinamentos(req, res) {
  try {
    const { baseRows, filteredRows, enriched, resumoPresencaPorId, adicionaisPorTurma } = await carregarTurmasEnriquecidas(req);

    const totalTreinamentos = enriched.length;
    const totalPrevistos = enriched.reduce((acc, item) => acc + n(item.participantes_previstos), 0);
    const totalTreinados = enriched.reduce((acc, item) => acc + item.presenca.baseParticipantes, 0);
    const totalPresentes = enriched.reduce((acc, item) => acc + item.presenca.diasPresente, 0);
    const totalAusentes = enriched.reduce((acc, item) => acc + item.presenca.diasAusente, 0);
    const totalJustificados = enriched.reduce((acc, item) => acc + item.presenca.diasJustificado, 0);
    const totalPendentes = enriched.reduce((acc, item) => acc + item.presenca.diasPendente, 0);
    const totalDiasRegistrados = enriched.reduce((acc, item) => acc + item.presenca.diasRegistrados, 0);

    // horas ministradas: soma de carga das turmas com participantes registrados
    // (carga × presentes inflava multi-sessão: 10 pessoas × 12 aulas = 120 "presentes")
    const horasMinistradas = enriched.reduce(
      (acc, item) => acc + (item.presenca.baseParticipantes > 0 ? parseHorasTexto(item.carga_horaria) : 0),
      0
    );
    const horasTreinadas = horasMinistradas; // alias mantido por compatibilidade
    const cargaHorariaTotal = enriched.reduce((acc, item) => acc + parseHorasTexto(item.carga_horaria), 0);

    // taxa de presença: presentes / (presentes + ausentes) — justificado e
    // pendente não contam contra a taxa (mesma regra da Frequência Individual)
    const taxaPresenca =
      totalPresentes + totalAusentes > 0
        ? Math.round((totalPresentes / (totalPresentes + totalAusentes)) * 100)
        : 0;

    // taxa de conclusão de chamada: dias já registrados (não pendentes) / dias esperados
    const taxaConclusaoChamada =
      totalDiasRegistrados > 0
        ? Math.round(((totalDiasRegistrados - totalPendentes) / totalDiasRegistrados) * 100)
        : 0;

    // execução: participantes efetivamente treinados / base ativa (previstos ou já treinados)
    const turmasComBase = enriched.filter(
      (item) => n(item.participantes_previstos) > 0 || item.presenca.baseParticipantes > 0
    );
    const baseAtiva = turmasComBase.reduce(
      (acc, item) => acc + Math.max(n(item.participantes_previstos), item.presenca.baseParticipantes),
      0
    );
    const taxaExecucao = baseAtiva > 0 ? Math.min(Math.round((totalTreinados / baseAtiva) * 100), 100) : 0;
    const mediaParticipantesPorTurma = totalTreinamentos > 0 ? Number((totalPrevistos / totalTreinamentos).toFixed(1)) : 0;
    const gapPrevistosVsTreinados = Math.max(totalPrevistos - totalTreinados, 0);

    // opções de filtro sempre construídas de baseRows (não filteredRows)
    // evita que selecionar um filtro esvazie as opções dos outros
    // Opções sem repetir o mesmo nome com grafia diferente ("Âmilis" x "Amilis"): o banco já filtra ignorando acento.
    const clientesSet = criarOpcoes();
    const instrutoresSet = criarOpcoes();
    const supervisoresSet = criarOpcoes();
    const statusSet = new Set();
    const modalidadeSet = new Set();

    for (const row of baseRows) {
      if (row.cliente && row.cliente !== "Sem cliente") clientesSet.add(row.cliente);
      todosOsInstrutores(row.instrutor, adicionaisPorTurma.get(Number(row.id)) || []).forEach((nm) => instrutoresSet.add(nm));
      supervisoresSet.add(row.supervisor);
      const modalidade = modalidadeDaTurma(row);
      // Ver statusCanonicoDaTurma acima — mesma fonte usada pelo filtro, para
      // as opções deste dropdown sempre baterem com o que o filtro de fato
      // aceita (inclui "Chamada pendente" etc., que a coluna crua não tinha).
      const status = statusCanonicoDaTurma(row, resumoPresencaPorId);
      if (status) statusSet.add(status);
      if (modalidade) modalidadeSet.add(modalidade);
    }

    const byCliente = new Map();
    const byInstrutor = new Map();

    for (const row of enriched) {
      const cliente = row.cliente || "Sem cliente";
      const chaveCliente = chaveNome(cliente);
      const p = row.presenca;

      if (!byCliente.has(chaveCliente)) {
        byCliente.set(chaveCliente, { cliente, total_turmas: 0, total_treinados: 0, presentes: 0, pendentes: 0, ausentes: 0, justificados: 0 });
      }
      const c = byCliente.get(chaveCliente);
      c.cliente = melhorRotulo(c.cliente, cliente);
      c.total_turmas += 1;
      c.total_treinados += p.baseParticipantes;
      c.presentes += p.diasPresente;
      c.pendentes += p.diasPendente;
      c.ausentes += p.diasAusente;
      c.justificados += p.diasJustificado;

      // Por instrutor, a TBT conta cheia para cada um (decisão do Ramon, 22/10/2026);
      // os totais acima (cliente, KPIs) contam a turma uma vez só.
      const nomesInstrutor = todosOsInstrutores(row.instrutor, row.instrutores_adicionais || []);
      for (const instrutor of (nomesInstrutor.length ? nomesInstrutor : ["Sem instrutor"])) {
        const chaveInstr = chaveNome(instrutor);
        if (!byInstrutor.has(chaveInstr)) {
          byInstrutor.set(chaveInstr, { instrutor, total_turmas: 0, total_treinados: 0, presentes: 0, ausentes: 0 });
        }
        const i = byInstrutor.get(chaveInstr);
        i.instrutor = melhorRotulo(i.instrutor, instrutor);
        i.total_turmas += 1;
        i.total_treinados += p.baseParticipantes;
        i.presentes += p.diasPresente;
        i.ausentes += p.diasAusente;
      }
    }

    // taxa_presenca por cliente/instrutor agora usa a MESMA regra do KPI geral
    // (presentes / (presentes + ausentes)) — antes cada bloco calculava diferente
    // e os números nunca batiam entre si
    const presencaPorCliente = Array.from(byCliente.values())
      .map((item) => ({
        ...item,
        taxa_presenca: item.presentes + item.ausentes > 0 ? Math.round((item.presentes / (item.presentes + item.ausentes)) * 100) : 0,
      }))
      .sort((a, b) => b.total_turmas - a.total_turmas || b.total_treinados - a.total_treinados)
      .slice(0, 10);

    const rankingInstrutores = Array.from(byInstrutor.values())
      .map((item) => ({
        ...item,
        taxa_presenca: item.presentes + item.ausentes > 0 ? Math.round((item.presentes / (item.presentes + item.ausentes)) * 100) : 0,
      }))
      .sort((a, b) => b.total_turmas - a.total_turmas || b.total_treinados - a.total_treinados)
      .slice(0, 10);

    // NPS e avaliações por turma
    let npsData = { media_nps: 0, media_qualidade: 0, media_prova: 0, total_avaliacoes: 0 };
    try {
      const turmaIds = filteredRows.map((r) => r.id).filter(Boolean);
      if (turmaIds.length > 0) {
        const placeholders = turmaIds.map(() => "?").join(",");
        const [[npsRow]] = await pool.query(
          `SELECT
            ROUND(AVG(nota_nps), 1) AS media_nps,
            ROUND(AVG(nota_qualidade), 1) AS media_qualidade,
            ROUND(AVG(nota_prova), 1) AS media_prova,
            COUNT(*) AS total_avaliacoes
           FROM avaliacoes
           WHERE treinamento_id IN (${placeholders})
             AND (nota_nps IS NOT NULL OR nota_qualidade IS NOT NULL OR nota_prova IS NOT NULL)`,
          turmaIds
        );
        // Varredura 16/11/2026: o NPS que o treinando responde no portal fica em
        // `avaliacoes_treinandos`; a média do card passa a somar as duas fontes
        // (sem dupla contagem — ver lib/npsFonte.js). Qualidade e prova seguem só
        // de `avaliacoes`.
        const [[npsUnif]] = await pool.query(
          `SELECT ROUND(AVG(av.nota_nps), 1) AS media_nps
             FROM ${await npsUnificadoSql()} av
            WHERE av.treinamento_id IN (${placeholders})`,
          turmaIds
        );
        if (npsRow) {
          npsData = {
            media_nps: Number(npsUnif?.media_nps || 0),
            media_qualidade: Number(npsRow.media_qualidade || 0),
            media_prova: Number(npsRow.media_prova || 0),
            total_avaliacoes: Number(npsRow.total_avaliacoes || 0),
          };
        }
      }
    } catch { /* avaliacoes opcionais */ }

    let oceano = {
      jornadas: 0,
      acoes: 0,
      sustentacoes: 0,
      tripulacao: 0,
      progresso_tripulacao: { em_percurso: 0, concluido: 0, em_sustentacao: 0 },
    };

    try {
      // Isolamento por tenant no bloco "Oceano" — mesmas colunas empresa_id
      // adicionadas em database/migrate.js (passo 17). empresaId nulo também
      // cobre a superintendente (cross-tenant, Pacote Superintendente).
      const { empresaId: oceanoEmpresaId } = tenantScopeFor(req, { crossTenantRoles: CROSS_TENANT_ROLES });
      const oceanoWhere = oceanoEmpresaId ? "WHERE empresa_id = ?" : "";
      const oceanoParams = oceanoEmpresaId ? [oceanoEmpresaId] : [];

      const [[jornadas]] = await pool.query(`SELECT COUNT(*) AS total FROM jornadas_desenvolvimento ${oceanoWhere}`, oceanoParams);
      const [[acoes]] = await pool.query(`SELECT COUNT(*) AS total FROM acoes_desenvolvimento ${oceanoWhere}`, oceanoParams);
      const [[sustentacoes]] = await pool.query(`SELECT COUNT(*) AS total FROM coaching_planos ${oceanoWhere}`, oceanoParams);
      const [[tripulacao]] = await pool.query(`SELECT COUNT(*) AS total FROM jornada_participantes ${oceanoWhere}`, oceanoParams);
      const [progresso] = await pool.query(`
        SELECT status_jornada, COUNT(*) AS total
        FROM jornada_participantes
        ${oceanoWhere}
        GROUP BY status_jornada
      `, oceanoParams).catch(() => [[]]);
      const progressMap = { em_percurso: 0, concluido: 0, em_sustentacao: 0 };
      for (const row of progresso) {
        const key = String(row.status_jornada || "").trim().toLowerCase();
        if (key in progressMap) progressMap[key] = n(row.total);
      }
      oceano = {
        jornadas: n(jornadas.total),
        acoes: n(acoes.total),
        sustentacoes: n(sustentacoes.total),
        tripulacao: n(tripulacao.total),
        progresso_tripulacao: progressMap,
      };
    } catch {

    }

    const ultimasTurmas = enriched.slice(0, 8).map((item) => {
      const p = item.presenca;
      return {
        ...item,
        base_ativa: p.baseParticipantes,
        taxa_presenca: p.taxaPresenca,
        presentes: p.diasPresente,
        pendentes: p.diasPendente,
        modalidade: modalidadeDaTurma(item),
        // status_canonico já vem calculado em `enriched` (statusCanonicoDaTurma)
        // e chega aqui pelo spread de `...item` logo acima.
      };
    });

    return res.json({
      ok: true,
      kpis: {
        treinamentos: totalTreinamentos,
        treinados: totalTreinados,
        participantes_previstos: totalPrevistos,
        presentes: totalPresentes,
        ausentes: totalAusentes,
        justificados: totalJustificados,
        pendentes: totalPendentes,
        taxa_presenca: taxaPresenca,
        taxa_conclusao_chamada: taxaConclusaoChamada,
        // mantido com o nome antigo por compatibilidade com o frontend
        // (não é um número "do dia" — é a execução do período filtrado)
        taxa_execucao_diaria: taxaExecucao,
        media_participantes_por_turma: mediaParticipantesPorTurma,
        horas_treinadas: n(horasTreinadas),
        horas_ministradas: n(horasMinistradas),
        carga_horaria_total: n(cargaHorariaTotal),
        clientes_ativos: clientesSet.lista().filter((item) => item && item !== "Sem cliente").length,
        clientes_com_treinamento: clientesSet.lista().filter((item) => item && item !== "Sem cliente").length,
        gap_previstos_vs_treinados: gapPrevistosVsTreinados,
      },
      filtros: {
        clientes: clientesSet.lista().filter(Boolean).sort((a, b) => String(a).localeCompare(String(b), "pt-BR")),
        instrutores: instrutoresSet.lista().filter(Boolean).sort((a, b) => String(a).localeCompare(String(b), "pt-BR")),
        supervisores: supervisoresSet.lista().filter(Boolean).sort((a, b) => String(a).localeCompare(String(b), "pt-BR")),
        // item já vem em Title Case de statusCanonicoDaTurma — value e label
        // são o mesmo texto de propósito (o filtro compara pelo texto exato).
        status: Array.from(statusSet)
          .sort((a, b) => String(a).localeCompare(String(b), "pt-BR"))
          .map((item) => ({ value: item, label: item })),
        modalidades: Array.from(modalidadeSet).map((item) => ({ value: item, label: item === "online" ? "Online" : "Presencial" })),
        subtipos: await listarSubtiposDoRecorte(req),
      },
      presenca_por_cliente: presencaPorCliente,
      ranking_instrutores: rankingInstrutores,
      ultimas_turmas: ultimasTurmas,
      oceano,
      nps: npsData,
    });
  } catch (error) {
    console.error("[dashboard] Erro:", error.message);
    return res.status(500).json({
      ok: false,
      message: "Erro ao carregar dashboard de treinamentos."});
  }
}

// GET /api/dashboard/treinamentos/exportar — exporta em Excel o MESMO
// recorte de turmas que a tabela "Turmas recentes" mostra na tela (que só
// exibe as 8 mais recentes) — aqui sai a lista completa do filtro aplicado.
async function exportarTreinamentos(req, res) {
  try {
    const { enriched } = await carregarTurmasEnriquecidas(req);
    const { novoWorkbook, adicionarTabela } = require("../lib/excelExport");

    const linhas = enriched.map((item) => ({
      tema: item.tema || "-",
      cliente: item.cliente || "-",
      instrutor: todosOsInstrutores(item.instrutor, item.instrutores_adicionais || []).join(", ") || "-",
      modalidade:
        modalidadeDaTurma(item) === "online" ? "Online"
          : modalidadeDaTurma(item) === "presencial" ? "Presencial" : "-",
      // Bug real (mesma raiz do filtro/tabela): usava normalizeStatus(item.status)
      // — texto cru do banco, nunca refletia cronograma/chamada pendente.
      // Excel exportado dizia "Planejada" pra turma que já estava rodando.
      status: item.status_canonico,
      data: item.data_inicio || item.data || null,
      base: item.presenca.baseParticipantes,
      presenca_pct: item.presenca.taxaPresenca,
      presentes: item.presenca.diasPresente,
      pendentes: item.presenca.diasPendente,
    }));

    const wb = novoWorkbook();
    adicionarTabela(wb, {
      nomeAba: "Turmas",
      colunas: [
        { titulo: "Turma", chave: "tema", largura: 32 },
        { titulo: "Cliente", chave: "cliente", largura: 22 },
        { titulo: "Instrutor", chave: "instrutor", largura: 24 },
        { titulo: "Modalidade", chave: "modalidade", largura: 14 },
        { titulo: "Status", chave: "status", largura: 18 },
        { titulo: "Data", chave: "data", largura: 13, formato: "data" },
        { titulo: "Base", chave: "base", largura: 10, formato: "inteiro" },
        { titulo: "Presença %", chave: "presenca_pct", largura: 13, formato: "percentual" },
        { titulo: "Presentes", chave: "presentes", largura: 12, formato: "inteiro" },
        { titulo: "Pendentes", chave: "pendentes", largura: 12, formato: "inteiro" },
      ],
      linhas,
    });

    const buf = await wb.xlsx.writeBuffer();
    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    res.setHeader("Content-Disposition", 'attachment; filename="dashboard-turmas.xlsx"');
    return res.send(Buffer.from(buf));
  } catch (error) {
    console.error("[dashboard] exportarTreinamentos:", error.message);
    return res.status(500).json({
      ok: false,
      message: "Erro ao exportar turmas."});
  }
}

module.exports = {
  getDashboardTreinamentos,
  exportarTreinamentos,
  // Reaproveitado pelo fechamento mensal (21/10/2026) — mesma fonte de presença/status.
  carregarTurmasEnriquecidas,
  parseHorasTexto,
};
