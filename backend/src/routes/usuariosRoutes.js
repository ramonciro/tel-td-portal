/**
 * usuariosRoutes.js — Gestão de usuários (/api/usuarios, exportação) e as travas de escopo/perfil/exclusão.
 * Cortado do index.js (Pacote 25, 18/12/2026): código movido sem alteração, na MESMA posição de registro (a ordem das rotas
 * importa e é travada pelo tests/rotas-inventario.test.js).
 */
const bcrypt = require("bcryptjs");
const pool = require("../lib/db");
const createCrudRouter = require("../routes/entityCrud");
const { escopoPerfilFor, motivoDeBloqueioDeUsuario, atorSemEscopoDeModulo, PERFIS_MODULO_PRIVADO } = require("../lib/perfilScope");
const { validarSenha } = require("../lib/politicaSenha");
const { resolverPessoa } = require("../services/pessoasService");
const { authRequired, authorizeRoles } = require("../middlewares/auth");
const { tenantScopeFor } = require("../lib/tenantScope");
const { registrarAuditoria } = require("../services/auditoria");

function registrar({ app }) {
/**
 * Fase 4 (isolamento multi-tenant) — descoberto na auditoria de 08/09/2026:
 * o CRUD genérico de /api/usuarios aceitava "perfil" e "empresa_id" sem
 * nenhuma restrição de valor. Um coordenador/supervisor/superintendente
 * comum (os únicos perfis liberados para editar usuário) conseguia:
 *   1. Se auto-promover (ou promover qualquer usuário da própria empresa) a
 *      "super_admin" via PUT/POST — e super_admin tem acesso irrestrito a
 *      TUDO no sistema, inclusive a outras empresas.
 *   2. Editar o "empresa_id" de um usuário livremente via PUT, movendo a
 *      conta para outra empresa.
 * Este hook barra os dois casos para quem não é já super_admin, e de
 * quebra fecha uma lacuna separada: a senha enviada por este endpoint nunca
 * era hasheada (só era hasheada nos fluxos de login/troca de senha
 * dedicados) — ficava em texto plano no banco entre a edição e o próximo
 * login (que faz o "upgrade" automático do hash). Agora já sai hasheada.
 */
/**
 * Fase 1 (padronização de gestão de usuários, 22/09/2026): "coordenadores
 * de módulo" (hoje coordenador_rs para R&S, metodologia para o módulo de
 * Metodologia — ver lib/perfilScope.js) ganharam acesso a esta mesma rota
 * pela Gestão de Usuários, no lugar de atalhos isolados (ex.:
 * rsController.criarUsuarioRS) que inseriam direto na tabela sem passar
 * por essas mesmas validações. Acesso "à mesma tela" não pode virar acesso
 * a usuário de fora do próprio módulo — por isso, quando o ator tem um
 * escopo de perfil definido, barramos aqui: criar fora do escopo, editar
 * um usuário que hoje está fora do escopo, ou mudar o perfil de alguém
 * para fora do escopo. A listagem (quem aparece) é filtrada à parte, no
 * `listFiltro` da rota — este hook só cobre escrita.
 */
function validarEscopoPerfil(dados, req, ctx) {
  const escopo = escopoPerfilFor(req);
  if (!escopo) return; // ator sem escopo (coordenador/supervisor/superintendente) — sem restrição

  const perfilAtualDoAlvo = ctx.antes ? String(ctx.antes.perfil || "").toLowerCase() : null;

  if (ctx.operation === "update" && perfilAtualDoAlvo && !escopo.includes(perfilAtualDoAlvo)) {
    const erro = new Error("Você não tem permissão para editar este usuário.");
    erro.status = 403;
    throw erro;
  }

  if ("perfil" in dados) {
    const perfilNovo = String(dados.perfil || "").toLowerCase();
    if (!escopo.includes(perfilNovo)) {
      const erro = new Error("Você só pode atribuir perfis do seu próprio módulo.");
      erro.status = 403;
      throw erro;
    }
  } else if (ctx.operation === "create") {
    // Criar sem perfil nenhum ficaria sem dono de escopo — exige explícito.
    const erro = new Error("Selecione o perfil do usuário.");
    erro.status = 400;
    throw erro;
  }
}

async function sanitizarEscritaUsuario(data, req, ctx) {
  const dados = { ...data };
  const perfilAtor = String(req.user?.perfil || "").toLowerCase();
  const atorEhSuperAdmin = perfilAtor === "super_admin";

  // `pessoa_id` só pode ser escrito por este próprio hook (ver mais abaixo,
  // a partir do CPF) — nunca aceito direto do corpo da requisição, senão
  // qualquer chamada à API conseguiria ligar a conta a qualquer pessoa de
  // qualquer empresa só informando o id.
  delete dados.pessoa_id;

  if ("perfil" in dados) {
    const perfilNovo = String(dados.perfil || "").toLowerCase();
    if (perfilNovo === "super_admin" && !atorEhSuperAdmin) {
      const erro = new Error("Você não tem permissão para atribuir o perfil super_admin.");
      erro.status = 403;
      throw erro;
    }
  }

  validarEscopoPerfil(dados, req, ctx);

  // Varredura 13/11/2026 (C1): contas do Núcleo/RH só pelo coordenador do módulo ou super_admin; Supervisor não sobe
  // de perfil; ninguém troca o próprio perfil nem se desativa por aqui.
  {
    const mudaAtivo = ctx.antes && "ativo" in dados && String(dados.ativo) !== String(ctx.antes.ativo) && String(dados.ativo) !== "1" && dados.ativo !== true;
    const motivo = motivoDeBloqueioDeUsuario(req, {
      antes: ctx.antes || null,
      novoPerfil: "perfil" in dados ? dados.perfil : undefined,
      mudaAtivo,
    });
    if (motivo) {
      const erro = new Error(motivo);
      erro.status = 403;
      throw erro;
    }
  }

  // Acesso do cliente ao RH (13/11/2026): o perfil cliente_rh enxerga resultados de pesquisa de uma empresa-cliente, por isso
  // só o coordenador do RH (ou o super_admin) cria, edita ou exclui esse acesso, e ele sempre precisa de um cliente definido.
  {
    const perfilAlvoAntes = ctx.antes ? String(ctx.antes.perfil || "").toLowerCase() : "";
    const perfilFinal = "perfil" in dados ? String(dados.perfil || "").toLowerCase() : perfilAlvoAntes;
    const mexeEmClienteRh = perfilFinal === "cliente_rh" || perfilAlvoAntes === "cliente_rh";
    if (mexeEmClienteRh) {
      if (!atorEhSuperAdmin && perfilAtor !== "coordenador_rh") {
        const erro = new Error("Só o coordenador do RH pode criar ou alterar o acesso de cliente.");
        erro.status = 403;
        throw erro;
      }
      const clienteFinal = "cliente" in dados ? dados.cliente : ctx.antes?.cliente;
      if (perfilFinal === "cliente_rh" && !String(clienteFinal ?? "").trim()) {
        const erro = new Error("Informe o cliente deste acesso. Sem cliente, o usuário não enxerga nenhuma pesquisa.");
        erro.status = 400;
        throw erro;
      }
    }
  }

  if (ctx.operation === "update" && "empresa_id" in dados && !atorEhSuperAdmin) {
    // Só o super_admin pode mover um usuário entre empresas por esta rota.
    delete dados.empresa_id;
  }

  if ("senha" in dados && dados.senha) {
    // Padrão de senha (14/11/2026): 8–72 caracteres, com letra e número. Vale ao criar e ao redefinir pela Gestão de Usuários.
    const erroSenha = validarSenha(dados.senha);
    if (erroSenha) {
      const erro = new Error(erroSenha);
      erro.status = 400;
      throw erro;
    }
    dados.senha = await bcrypt.hash(String(dados.senha), 10);
  }

  // Cadastro único de pessoas (Fase 2, item 2 — 28/09/2026): campo opcional
  // de CPF na Gestão de Usuários (qualquer perfil — decisão do Ramon).
  // `cpf` nunca é coluna de `usuarios` (por isso não está em `fields`,
  // logo nunca vai pro INSERT/UPDATE sozinho) — serve só, de passagem,
  // pra resolver/ligar a pessoa correspondente via `resolverPessoa()`,
  // o mesmo mecanismo já usado no resto do Cadastro Único. Sem CPF
  // informado, nada muda: conta continua sem pessoa_id, login por e-mail,
  // exatamente como sempre foi.
  const cpfInformado = dados.cpf != null ? String(dados.cpf).replace(/\D/g, "") : "";
  if (cpfInformado) {
    const nomeParaResolver = ("nome" in dados ? dados.nome : ctx.antes?.nome) || null;
    if (nomeParaResolver && req.empresaId) {
      try {
        const { pessoa } = await resolverPessoa(
          {
            empresaId: req.empresaId,
            nome: nomeParaResolver,
            cpf: cpfInformado,
            cliente: "cliente" in dados ? dados.cliente : ctx.antes?.cliente,
          },
          pool
        );
        dados.pessoa_id = pessoa.id;
      } catch (erroPessoa) {
        console.error("[usuarios] resolverPessoa falhou:", erroPessoa.message || erroPessoa);
      }
    }
  }
  delete dados.cpf;

  return dados;
}

/**
 * Fase 1 (22/09/2026) — mesma régua de escopo, agora para exclusão (não
 * passa por beforeWrite). Ver validarEscopoPerfil acima.
 */
async function bloquearExclusaoForaDoEscopo(antes, req) {
  const perfilAtor = String(req.user?.perfil || "").toLowerCase();
  // Varredura 13/11/2026 (I4): ninguém exclui a própria conta, e o último super_admin ativo não pode ser excluído.
  if (Number(antes?.id) === Number(req.user?.id)) {
    const erro = new Error("Você não pode excluir a própria conta.");
    erro.status = 403;
    throw erro;
  }
  if (String(antes?.perfil || "").toLowerCase() === "super_admin") {
    const [[{ restantes }]] = await pool.query(
      "SELECT COUNT(*) AS restantes FROM usuarios WHERE perfil = 'super_admin' AND ativo = 1 AND id <> ?",
      [antes.id]
    );
    if (!Number(restantes)) {
      const erro = new Error("Não é possível excluir o último super_admin ativo.");
      erro.status = 409;
      throw erro;
    }
  }
  if (atorSemEscopoDeModulo(req) && perfilAtor !== "super_admin") {
    const motivo = motivoDeBloqueioDeUsuario(req, { antes: { ...antes, id: -1 }, novoPerfil: undefined, mudaAtivo: false });
    if (motivo) {
      const erro = new Error(motivo);
      erro.status = 403;
      throw erro;
    }
  }
  if (String(antes?.perfil || "").toLowerCase() === "cliente_rh" && perfilAtor !== "coordenador_rh" && perfilAtor !== "super_admin") {
    const erro = new Error("Só o coordenador do RH pode excluir o acesso de cliente.");
    erro.status = 403;
    throw erro;
  }
  const escopo = escopoPerfilFor(req);
  if (!escopo) return;
  const perfilAlvo = String(antes?.perfil || "").toLowerCase();
  if (!escopo.includes(perfilAlvo)) {
    const erro = new Error("Você não tem permissão para excluir este usuário.");
    erro.status = 403;
    throw erro;
  }
}

// Gestão de Usuários — exportação em Excel (restaurada em 14/10/2026: a rota
// existia desde o redesign de 16/09 e foi perdida num upload de index.js
// mais antigo em 19/09). Registrada ANTES do mount genérico abaixo, senão o
// router de CRUD trataria "exportar" como um :id. Respeita o mesmo recorte da
// listagem: tenant do ator e, para coordenador_rs/metodologia, só os perfis do
// próprio módulo.
const PERFIL_LABEL_EXPORT = {
  coordenador: "Coordenador",
  supervisor: "Supervisor",
  instrutor: "Instrutor",
  treinando: "Treinando",
  superintendente: "Superintendente",
  coaching: "Coaching",
  metodologia: "Metodologia",
  assistente_treinamento: "Assistente de Treinamento",
  analista_conteudo: "Analista de Conteúdo",
  coordenador_rs: "Coordenador R&S",
  gestor_rs: "Gestor R&S",
  coordenador_nusp: "Coordenador do Núcleo",
  analista_nusp: "Analista do Núcleo",
  gestor_nusp: "Gestor do Núcleo",
  coordenador_rh: "Coordenador do RH",
  analista_rh: "Analista do RH",
  gestor_rh: "Gestor do RH",
  cliente_rh: "Cliente (RH)",
  super_admin: "Super Admin",
};

app.get(
  "/api/usuarios/exportar",
  authRequired,
  authorizeRoles("coordenador", "supervisor", "instrutor", "superintendente", "coaching", "metodologia", "coordenador_rs", "coordenador_nusp"),
  async (req, res) => {
    try {
      const { empresaId } = tenantScopeFor(req, {});
      const ids = String(req.query.ids || "")
        .split(",")
        .map((v) => Number(v.trim()))
        .filter((v) => Number.isInteger(v) && v > 0);

      const condicoes = [];
      const params = [];
      if (empresaId !== null && empresaId !== undefined) {
        condicoes.push("empresa_id = ?");
        params.push(empresaId);
      }
      const escopo = escopoPerfilFor(req);
      if (escopo && escopo.length) {
        condicoes.push(`perfil IN (${escopo.map(() => "?").join(",")})`);
        params.push(...escopo);
      } else if (atorSemEscopoDeModulo(req)) {
        condicoes.push(`(perfil IS NULL OR perfil NOT IN (${PERFIS_MODULO_PRIVADO.map(() => "?").join(",")}))`);
        params.push(...PERFIS_MODULO_PRIVADO);
      }
      if (ids.length) {
        condicoes.push(`id IN (${ids.map(() => "?").join(",")})`);
        params.push(...ids);
      }
      const where = condicoes.length ? `WHERE ${condicoes.join(" AND ")}` : "";

      const [linhas] = await pool.query(
        `SELECT nome, email, perfil, cliente, ativo, criado_em
         FROM usuarios ${where}
         ORDER BY nome`,
        params
      );

      const { novoWorkbook, adicionarTabela } = require("../lib/excelExport");
      const wb = novoWorkbook();
      adicionarTabela(wb, {
        nomeAba: "Usuários",
        colunas: [
          { titulo: "Nome", chave: "nome" },
          { titulo: "E-mail", chave: "email" },
          { titulo: "Perfil", chave: "perfil" },
          { titulo: "Operações vinculadas", chave: "operacoes" },
          { titulo: "Status", chave: "status" },
          { titulo: "Criado em", chave: "criado_em", formato: "data" },
        ],
        linhas: linhas.map((u) => ({
          nome: u.nome,
          email: u.email || "-",
          perfil: PERFIL_LABEL_EXPORT[String(u.perfil || "").toLowerCase()] || u.perfil || "-",
          operacoes: u.cliente || "-",
          status: u.ativo ? "Ativo" : "Inativo",
          criado_em: u.criado_em,
        })),
      });

      const buf = await wb.xlsx.writeBuffer();
      registrarAuditoria({
        usuario: req.user,
        acao: "exportar",
        entidade: "usuario",
        entidadeId: ids.length === 1 ? ids[0] : null,
        resumo: `${req.user?.nome || "Alguém"} exportou ${linhas.length} usuário(s) em Gestão de Usuários${ids.length ? ` (ids: ${ids.join(",")})` : ""}`,
        ip: req.ip,
      });
      res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
      res.setHeader("Content-Disposition", 'attachment; filename="usuarios.xlsx"');
      return res.send(Buffer.from(buf));
    } catch (error) {
      console.error("[usuarios] exportar:", error.message);
      return res.status(500).json({ ok: false, message: "Erro ao exportar usuários" });
    }
  }
);

app.use(
  "/api/usuarios",
  createCrudRouter({
    table: "usuarios",
    fields: [
      "nome",
      "email",
      "senha",
      "perfil",
      "cliente",
      "ativo",
      "troca_senha_obrigatoria",
      "pode_acessar_oceano_desenvolvimento",
      "empresa_id",
      // Cadastro único de pessoas (Fase 2, item 2 — 28/09/2026): ligação
      // com `pessoas`, resolvida em sanitizarEscritaUsuario() a partir do
      // CPF opcional do formulário — nunca vem direto do corpo da
      // requisição (não seria seguro deixar o front escolher o pessoa_id
      // de qualquer jeito), só o próprio beforeWrite escreve aqui.
      "pessoa_id",
    ],
    multiTenant: true, // Sprint 1
    beforeWrite: sanitizarEscritaUsuario, // Fase 4 (+ escopo por perfil, Fase 1 22/09/2026)
    beforeDelete: bloquearExclusaoForaDoEscopo, // Fase 1 (22/09/2026)
    // Fase 1 (22/09/2026): coordenador_rs e metodologia só listam usuários
    // do próprio módulo por esta rota — ver lib/perfilScope.js. Quem não
    // tem escopo definido (coordenador, supervisor, instrutor,
    // superintendente, coaching) continua vendo a lista inteira do tenant,
    // sem nenhuma mudança de comportamento.
    listFiltro: (req) => {
      const escopo = escopoPerfilFor(req);
      if (escopo && escopo.length) {
        return { sql: `perfil IN (${escopo.map(() => "?").join(",")})`, params: escopo };
      }
      // Varredura 13/11/2026 (C1): coordenador/supervisor/instrutor etc. não enxergam as contas privadas do Núcleo/RH.
      if (atorSemEscopoDeModulo(req)) {
        return { sql: `(perfil IS NULL OR perfil NOT IN (${PERFIS_MODULO_PRIVADO.map(() => "?").join(",")}))`, params: PERFIS_MODULO_PRIVADO };
      }
      return null;
    },
    hideFields: ["senha", "senha_hash", "codigo_acesso", "codigo_acesso_expira"], // Fase 4 — hash da senha nunca sai na listagem
    listMiddlewares: [authRequired, authorizeRoles("coordenador", "supervisor", "instrutor", "superintendente", "coaching", "metodologia", "coordenador_rs", "coordenador_nusp", "coordenador_rh")],
    createMiddlewares: [authRequired, authorizeRoles("coordenador", "supervisor", "superintendente", "coordenador_rs", "metodologia", "coordenador_nusp", "coordenador_rh")],
    updateMiddlewares: [authRequired, authorizeRoles("coordenador", "supervisor", "superintendente", "coordenador_rs", "metodologia", "coordenador_nusp", "coordenador_rh")],
    deleteMiddlewares: [authRequired, authorizeRoles("coordenador", "superintendente", "coordenador_rs", "metodologia", "coordenador_nusp", "coordenador_rh")],
    auditoria: {
      entidade: "usuario",
      resumoCriar: (dados) => `Criou o usuário "${dados.nome || "?"}" (${dados.perfil || "sem perfil"})`,
      resumoEditar: (antes, depois) => {
        const alvo = antes?.nome || `#${antes?.id}`;
        if ("senha" in depois) return `Alterou a senha do usuário "${alvo}"`;
        if (depois.perfil && depois.perfil !== antes?.perfil) {
          return `Mudou o perfil de "${alvo}" de "${antes?.perfil}" para "${depois.perfil}"`;
        }
        if ("ativo" in depois && String(depois.ativo) !== String(antes?.ativo)) {
          return `${String(depois.ativo) === "1" ? "Reativou" : "Desativou"} o usuário "${alvo}"`;
        }
        return `Editou o usuário "${alvo}"`;
      },
      resumoExcluir: (antes) => `Excluiu o usuário "${antes?.nome || "?"}" (${antes?.perfil || "sem perfil"})`,
    },
  })
);
}

module.exports = { registrar };
