/**
 * jobsConquistasSaudeRoutes.js — Disparo manual dos jobs, conquistas, unificar supervisores e tela de saúde.
 * Cortado do index.js (Pacote 25, 18/12/2026): código movido sem alteração, na MESMA posição de registro (a ordem das rotas
 * importa e é travada pelo tests/rotas-inventario.test.js).
 */
const registroJobs = require("../lib/registroJobs");
const pool = require("../lib/db");
const { authRequired, requireSuperAdmin, authorizeRoles } = require("../middlewares/auth");
const { rodarDigestPendencias, montarResumoEmpresa } = require("../jobs/pendenciasDigest");
const { rodarLembretesAula } = require("../jobs/lembretesAula");
const { rodarCalculoConquistas } = require("../jobs/conquistasJob");
const { rodarCertificadosAutomaticos } = require("../jobs/certificadosAutomaticos");
const { listarConquistas } = require("../services/gamificacaoService");
const { getAnaliseComentarios } = require("../services/analiseComentariosService");
const { tenantScopeFor } = require("../lib/tenantScope");
const { getResumoCacheadoDoDia, gerarTextoResumo } = require("../services/resumoExecutivoService");
const { statusBackup, rodarBackup } = require("../services/backupService");
const { registrarAuditoria } = require("../services/auditoria");
const { sondarBanco, snapshot: snapshotSaude } = require("../lib/saudeBanco");
const { statusMigracoes } = require("../database/runner");

function registrar({ app }) {
// Fase 2 — disparo manual dos jobs de e-mail (além do agendamento automático
// em jobs/scheduler.js). Útil para testar sem esperar o horário do cron, e
// para reenviar sob demanda caso um envio automático falhe.
app.post(
  "/api/admin/jobs/rodar-pendencias",
  authRequired,
  requireSuperAdmin,
  async (req, res) => {
    try {
      const resultado = await rodarDigestPendencias();
      return res.json({ ok: true, resultado });
    } catch (error) {
      console.error("Erro ao rodar digest de pendências:", error);
      return res.status(500).json({ ok: false, message: "Erro ao rodar o resumo de pendências."});
    }
  }
);

app.post(
  "/api/admin/jobs/rodar-lembretes",
  authRequired,
  requireSuperAdmin,
  async (req, res) => {
    try {
      const resultado = await rodarLembretesAula();
      return res.json({ ok: true, resultado });
    } catch (error) {
      console.error("Erro ao rodar lembretes de aula:", error);
      return res.status(500).json({ ok: false, message: "Erro ao rodar os lembretes de aula."});
    }
  }
);

app.post(
  "/api/admin/jobs/rodar-conquistas",
  authRequired,
  requireSuperAdmin,
  async (req, res) => {
    try {
      const resultado = await rodarCalculoConquistas();
      return res.json({ ok: true, resultado });
    } catch (error) {
      console.error("Erro ao calcular conquistas:", error);
      return res.status(500).json({ ok: false, message: "Erro ao calcular conquistas."});
    }
  }
);

// Pacote 3 — certificado automático ao concluir a turma (além do
// agendamento automático em jobs/scheduler.js, 05h diário).
app.post(
  "/api/admin/jobs/rodar-certificados-automaticos",
  authRequired,
  requireSuperAdmin,
  async (req, res) => {
    try {
      const resultado = await rodarCertificadosAutomaticos();
      return res.json({ ok: true, resultado });
    } catch (error) {
      console.error("Erro ao rodar certificados automáticos:", error);
      return res.status(500).json({ ok: false, message: "Erro ao rodar certificados automáticos."});
    }
  }
);

// Fase 3 — "Minhas Conquistas" (gamificação de treinando E de instrutor,
// sem custo/sem IA — ver services/gamificacaoService.js). Qualquer perfil
// autenticado consulta a própria lista, sob o próprio nome (mesmo
// auto-escopo de "minhas-turmas"/"Meu Desempenho") — o tipo de entidade é
// derivado do próprio perfil logado (instrutor → 'instrutor', qualquer
// outro perfil → 'treinando'). Coordenador/supervisor/superintendente pode
// consultar qualquer pessoa via ?nome=&tipo= (visão gerencial).
app.get("/api/minhas-conquistas", authRequired, async (req, res) => {
  try {
    const perfil = String(req.user?.perfil || "").toLowerCase();
    const podeConsultarOutro = ["coordenador", "supervisor", "superintendente"].includes(perfil);
    const nome = (podeConsultarOutro && req.query.nome) ? req.query.nome : req.user?.nome;
    const tipo = (podeConsultarOutro && req.query.tipo === "instrutor") || perfil === "instrutor"
      ? "instrutor"
      : "treinando";

    if (!nome) {
      return res.status(400).json({ message: "Nome não informado." });
    }

    const conquistas = await listarConquistas(req.empresaId || null, tipo, nome);
    return res.json({ nome, tipo, conquistas });
  } catch (error) {
    console.error("Erro ao buscar conquistas:", error);
    return res.status(500).json({ message: "Erro ao buscar conquistas." });
  }
});

// Fase 3 — "análise de comentários" das respostas de NPS do treinando. Sem
// IA/LLM (decisão do Ramon) — classificação por palavra-chave em português,
// ver services/analiseComentariosService.js. Calculada sob demanda (não é
// cacheada — é uma consulta pontual da coordenação, com filtros livres).
// Instrutor só analisa os próprios comentários (auto-escopo, mesmo padrão
// de "Meu Desempenho"); coordenador/supervisor/superintendente pode
// filtrar por qualquer turma/instrutor/cliente/período.
app.get(
  "/api/analise-comentarios",
  authRequired,
  authorizeRoles("coordenador", "supervisor", "superintendente", "instrutor"),
  async (req, res) => {
    try {
      const perfil = String(req.user?.perfil || "").toLowerCase();
      const instrutor = perfil === "instrutor" ? req.user?.nome : (req.query.instrutor || undefined);

      const resultado = await getAnaliseComentarios({
        empresaId: req.empresaId || null,
        treinamentoId: req.query.treinamento_id ? Number(req.query.treinamento_id) : undefined,
        instrutor,
        cliente: req.query.cliente || undefined,
        inicio: req.query.inicio || undefined,
        fim: req.query.fim || undefined,
      });

      return res.json(resultado);
    } catch (error) {
      console.error("Erro na análise de comentários:", error);
      return res.status(500).json({ message: "Erro ao analisar comentários." });
    }
  }
);

// Fase 3 — "resumo executivo automático" do Dashboard (bloco Oceano). Sem
// IA/LLM (decisão do Ramon: "vamos seguir sem custo por enquanto") — texto
// fixo por template, ver services/resumoExecutivoService.js. Normalmente
// serve o resumo já cacheado pelo job das 07h (jobs/pendenciasDigest.js);
// se ainda não houver cache para hoje, gera na hora (sem cachear) para a
// tela nunca ficar vazia. Mesmas roles do Dashboard/resumo de desempenho.
app.get(
  "/api/dashboard/resumo-executivo",
  authRequired,
  authorizeRoles("coordenador", "supervisor", "superintendente"),
  async (req, res) => {
    try {
      // Pacote Superintendente (24/09/2026): montarResumoEmpresa(null) já
      // agrega todos os tenants corretamente (delega para getAlertas/
      // getResumoExecutivo/getResumoPresenca, os mesmos resolvers usados nas
      // outras 3 telas, todos cientes de empresaId=null). O cache diário
      // (resumos_executivos_diarios) já tinha uma linha própria pra
      // empresa_id NULL (mesma usada por super_admin) — a superintendente
      // agora reaproveita essa mesma linha global.
      const { empresaId } = tenantScopeFor(req, { crossTenantRoles: ["superintendente"] });
      const cacheado = await getResumoCacheadoDoDia(empresaId);
      if (cacheado) {
        return res.json({ texto: cacheado.texto, gerado_em: cacheado.gerado_em, cache: true });
      }

      const resumo = await montarResumoEmpresa(empresaId);
      const texto = gerarTextoResumo(resumo);
      return res.json({ texto, gerado_em: new Date().toISOString(), cache: false });
    } catch (error) {
      console.error("Erro ao buscar resumo executivo:", error);
      return res.status(500).json({ message: "Erro ao buscar o resumo executivo." });
    }
  }
);

// Backup externo (21/10/2026) — roda sozinho todo dia às 02h30 (jobs/scheduler.js);
// aqui dá para disparar na hora e consultar o estado. O disparo responde 202
// e segue em segundo plano (pode levar minutos); o resultado aparece em
// GET /api/admin/backup/status e nos registros do servidor.
app.post(
  "/api/admin/jobs/rodar-backup",
  authRequired,
  requireSuperAdmin,
  async (req, res) => {
    const st = statusBackup();
    if (!st.configurado) {
      return res.status(409).json({ ok: false, message: "Backup externo não está configurado (variáveis BACKUP_S3_*)." });
    }
    if (st.em_execucao) {
      return res.status(409).json({ ok: false, message: "Já existe um backup em andamento." });
    }
    rodarBackup({ origem: `manual:${req.user?.nome || req.user?.id || "?"}` })
      .then((r) => console.log("[backup] Manual concluído:", JSON.stringify(r)))
      .catch((e) => console.error("[backup] Manual falhou:", e.message));
    return res.status(202).json({ ok: true, message: "Backup iniciado. Acompanhe em /api/admin/backup/status." });
  }
);

app.get(
  "/api/admin/backup/status",
  authRequired,
  authorizeRoles("coordenador", "supervisor", "superintendente"),
  (req, res) => res.json({ ok: true, ...statusBackup() })
);


// Tela de saúde do sistema (O7, 26/11/2026) — só o Super Admin. Reúne em um lugar o que antes só se via no Railway:
// versão no ar, banco, backup, último disparo de cada job agendado e os últimos erros do servidor.
// Nada aqui altera dados. Os registros de jobs ficam na tabela sistema_jobs (sobrevivem a reinícios);
// os erros recentes ficam em memória (zeram a cada reinício, e a tela avisa desde quando valem).
// Unificar supervisor duplicado (01/12/2026) — só o Super Admin. GET mostra os grupos ("Âmilis"/"Amilis"), POST grava
// o nome escolhido em todas as variantes do grupo (tudo ou nada, sem cruzar ambientes). Ver unificarSupervisoresService.js.
app.get("/api/admin/unificar-supervisores", authRequired, requireSuperAdmin, async (req, res) => {
  try {
    return res.json({ ok: true, ...(await require("../services/unificarSupervisoresService").analisar()) });
  } catch (error) {
    console.error("[unificar-supervisores] analisar:", error.message);
    return res.status(500).json({ ok: false, message: "Não foi possível analisar os nomes dos supervisores." });
  }
});
app.post("/api/admin/unificar-supervisores", authRequired, requireSuperAdmin, async (req, res) => {
  try {
    const r = await require("../services/unificarSupervisoresService").aplicar(req.body?.decisoes);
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

app.get("/api/admin/saude", authRequired, requireSuperAdmin, async (req, res) => {
  try {
    const inicioSonda = Date.now();
    const bancoRespondeu = await sondarBanco();
    const latenciaMs = Date.now() - inicioSonda;
    const snap = snapshotSaude();
    const bk = statusBackup();
    const jobs = await registroJobs.resumoDosJobs();
    const erros = registroJobs.errosRecentes();
    const migracoes = await statusMigracoes();
    // Diagnóstico só de leitura: tabela "schema_migrations" que já existia no banco antes das migrações numeradas (não é do portal).
    let tabelaDesconhecida = null;
    try {
      const [linhasT] = await pool.query(
        `SELECT TABLE_ROWS AS linhas, CREATE_TIME AS criada_em, ENGINE AS motor FROM information_schema.TABLES
          WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'schema_migrations' LIMIT 1`
      );
      const t = linhasT[0];
      if (t) {
        const [cols] = await pool.query(
          `SELECT COLUMN_NAME AS nome, COLUMN_TYPE AS tipo FROM information_schema.COLUMNS
            WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'schema_migrations' ORDER BY ORDINAL_POSITION`
        );
        tabelaDesconhecida = { nome: "schema_migrations", linhas: Number(t.linhas || 0), criada_em: t.criada_em, motor: t.motor, colunas: cols.map((c) => `${c.nome} ${c.tipo}`) };
      }
    } catch (_) { /* diagnóstico opcional */ }

    let backupSituacao = "desligado";
    if (bk.configurado) {
      if (bk.horas_desde_ultimo_ok === null) backupSituacao = "sem_registro";
      else if (bk.horas_desde_ultimo_ok > 36) backupSituacao = "atrasado";
      else if (bk.ultimo && bk.ultimo.ok === false) backupSituacao = "erro";
      else backupSituacao = "ok";
    }

    // Contas e senhas (só contagens; o banco guarda apenas o hash, então não dá para saber a senha de ninguém).
    let contas = null;
    try {
      const [[c]] = await pool.query(
        `SELECT COUNT(*) AS ativas,
                COALESCE(SUM(codigo_acesso IS NOT NULL), 0) AS aguardando_primeiro_acesso,
                COALESCE(SUM(codigo_acesso IS NULL AND troca_senha_obrigatoria = 1), 0) AS troca_pendente,
                COALESCE(SUM(codigo_acesso IS NULL AND senha NOT LIKE '$2%'), 0) AS senha_em_texto_plano
           FROM usuarios WHERE ativo = 1`
      );
      contas = {
        ativas: Number(c.ativas), aguardando_primeiro_acesso: Number(c.aguardando_primeiro_acesso),
        troca_pendente: Number(c.troca_pendente), senha_em_texto_plano: Number(c.senha_em_texto_plano),
      };
    } catch (_) { /* contagem opcional */ }

    const jobsComProblema = jobs.filter((j) => j.situacao === "erro" || j.situacao === "atrasado").length;
    const migracoesComAviso = Boolean(
      migracoes.registrado && ((migracoes.legado && migracoes.legado.avisos > 0) || migracoes.alteradas_depois_de_aplicadas.length > 0)
    );
    let geral = "ok";
    if (!bancoRespondeu || snap.migracoes !== "ok") geral = "critico";
    else if (jobsComProblema > 0 || migracoesComAviso || backupSituacao === "atrasado" || backupSituacao === "erro") geral = "atencao";

    const sha = process.env.RAILWAY_GIT_COMMIT_SHA || process.env.VERCEL_GIT_COMMIT_SHA || null;
    return res.json({
      ok: true,
      gerado_em: new Date().toISOString(),
      geral,
      versao: {
        commit: sha,
        commit_curto: sha ? sha.slice(0, 7) : null,
        mensagem_commit: process.env.RAILWAY_GIT_COMMIT_MESSAGE || null,
        branch: process.env.RAILWAY_GIT_BRANCH || null,
        deploy_id: process.env.RAILWAY_DEPLOYMENT_ID || null,
        ambiente: process.env.RAILWAY_ENVIRONMENT_NAME || process.env.NODE_ENV || null,
        node: process.version,
        no_ar_ha_segundos: snap.uptime_segundos,
      },
      banco: {
        responde: bancoRespondeu,
        latencia_ms: latenciaMs,
        migracoes: snap.migracoes,
        migracoes_detalhe: migracoes,
        tabela_desconhecida: tabelaDesconhecida,
        ultima_falha_em: snap.ultima_falha_em,
        ultimo_erro: snap.ultimo_erro,
      },
      backup: {
        situacao: backupSituacao,
        configurado: bk.configurado,
        em_execucao: bk.em_execucao,
        horas_desde_ultimo_ok: bk.horas_desde_ultimo_ok,
        limite_horas: 36,
        ultimo: bk.ultimo,
      },
      contas,
      jobs,
      erros,
    });
  } catch (error) {
    console.error("Erro ao montar a tela de saúde:", error);
    return res.status(500).json({ ok: false, message: "Erro ao montar a tela de saúde do sistema." });
  }
});
}

module.exports = { registrar };
