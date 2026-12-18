/**
 * adminController.js — Sprint 4 (hotfix v3)
 *
 * Completamente resiliente a migrations pendentes.
 * Cada query que referencia colunas opcionais tem try/catch individual.
 * Funciona mesmo sem Sprint 1, 3 ou 4 aplicados.
 */

const pool = require('../lib/db');
const { validarSenha } = require('../lib/politicaSenha');

/* ─── helpers ──────────────────────────────────────────────────────────────── */
function gerarSenha(len = 10) {
  const chars = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789';
  const crypto = require('crypto');
  // Repete até cair no padrão de senha do Portal (letra + número) — com 10 caracteres quase nunca precisa.
  for (;;) {
    let out = '';
    for (let i = 0; i < len; i++) out += chars[crypto.randomInt(chars.length)];
    if (!validarSenha(out)) return out;
  }
}

const PLANOS_PADRAO = [
  { id: 1, slug: 'basico',       nome: 'Básico',       limite_usuarios: 30,   limite_turmas: 50,   descricao: 'Até 30 usuários e 50 turmas' },
  { id: 2, slug: 'profissional', nome: 'Profissional', limite_usuarios: 100,  limite_turmas: 300,  descricao: 'Até 100 usuários e 300 turmas' },
  { id: 3, slug: 'enterprise',   nome: 'Enterprise',   limite_usuarios: 9999, limite_turmas: 9999, descricao: 'Sem limites operacionais' },
];

async function contarTabela(tabela, filtro = '') {
  try {
    const sql = `SELECT COUNT(*) AS n FROM \`${tabela}\` ${filtro}`;
    const [[{ n }]] = await pool.query(sql);
    return Number(n || 0);
  } catch (_) {
    return 0; // tabela ou coluna não existe
  }
}

/* ─── GET /api/admin/stats ─────────────────────────────────────────────────── */
async function getGlobalStats(req, res) {
  try {
    const total_empresas    = await contarTabela('empresas');
    const empresas_ativas   = await contarTabela('empresas', 'WHERE ativo = 1');
    const total_usuarios    = await contarTabela('usuarios', 'WHERE super_admin = 0');
    const total_turmas      = await contarTabela('treinamentos');
    const total_certificados = await contarTabela('certificados');

    let distribuicao_planos = [];
    try {
      const [rows] = await pool.query(
        'SELECT plano, COUNT(*) AS qtd FROM empresas GROUP BY plano ORDER BY qtd DESC'
      );
      distribuicao_planos = rows;
    } catch (_) {}

    return res.json({
      empresas_ativas,
      total_empresas,
      total_usuarios,
      total_turmas,
      total_certificados,
      distribuicao_planos,
    });
  } catch (error) {
    console.error('[admin] getGlobalStats:', error.message);
    return res.status(500).json({ ok: false, message: 'Erro ao buscar stats'});
  }
}

/* ─── GET /api/admin/empresas ──────────────────────────────────────────────── */
async function listEmpresas(req, res) {
  try {
    // SELECT básico — colunas que sempre existem
    const [empresas] = await pool.query('SELECT * FROM empresas ORDER BY nome ASC');

    // Contagens por empresa — cada uma com fallback 0
    const uMap = {};
    try {
      const [rows] = await pool.query(
        'SELECT empresa_id, COUNT(*) AS qtd FROM usuarios WHERE empresa_id IS NOT NULL GROUP BY empresa_id'
      );
      rows.forEach((r) => { uMap[r.empresa_id] = Number(r.qtd); });
    } catch (_) {}

    const tMap = {};
    try {
      const [rows] = await pool.query(
        'SELECT empresa_id, COUNT(*) AS qtd FROM treinamentos WHERE empresa_id IS NOT NULL GROUP BY empresa_id'
      );
      rows.forEach((r) => { tMap[r.empresa_id] = Number(r.qtd); });
    } catch (_) {}

    const cMap = {};
    try {
      const [rows] = await pool.query(
        'SELECT empresa_id, COUNT(*) AS qtd FROM certificados WHERE empresa_id IS NOT NULL GROUP BY empresa_id'
      );
      rows.forEach((r) => { cMap[r.empresa_id] = Number(r.qtd); });
    } catch (_) {}

    const result = empresas.map((e) => ({
      ...e,
      total_usuarios:     uMap[e.id] || 0,
      total_turmas:       tMap[e.id] || 0,
      total_certificados: cMap[e.id] || 0,
    }));

    return res.json(result);
  } catch (error) {
    console.error('[admin] listEmpresas:', error.message);
    return res.status(500).json({ ok: false, message: 'Erro ao listar empresas'});
  }
}

/* ─── GET /api/admin/empresas/:id ──────────────────────────────────────────── */
async function getEmpresa(req, res) {
  try {
    const { id } = req.params;
    const [rows] = await pool.query('SELECT * FROM empresas WHERE id = ? LIMIT 1', [id]);
    if (!rows.length) return res.status(404).json({ ok: false, message: 'Empresa não encontrada' });

    const empresa = rows[0];

    // Nunca interpolar `id` direto na string SQL — mesmo vindo de uma rota
    // restrita a super_admin, contarTabela() monta a query por concatenação,
    // então isso seria uma injeção de SQL clássica. Number() neutraliza
    // qualquer coisa que não seja um id numérico (mesmo padrão já usado em
    // deleteEmpresa/verificacoes, logo abaixo neste mesmo arquivo).
    const empresaIdNum = Number(id) || 0;
    const stats = {
      total_usuarios:     await contarTabela('usuarios',    `WHERE empresa_id = ${empresaIdNum}`),
      total_turmas:       await contarTabela('treinamentos',`WHERE empresa_id = ${empresaIdNum}`),
      total_certificados: await contarTabela('certificados',`WHERE empresa_id = ${empresaIdNum}`),
      total_presencas:    await contarTabela('presencas',   `WHERE empresa_id = ${empresaIdNum}`),
    };

    let usuarios = [];
    try {
      const [uRows] = await pool.query(
        `SELECT id, nome, email, perfil, ativo, criado_em
         FROM usuarios WHERE empresa_id = ? ORDER BY perfil DESC, nome ASC`,
        [id]
      );
      usuarios = uRows;
    } catch (error) {
      // BUGFIX (11/09/2026): o fallback antigo, ao falhar esta consulta,
      // caía numa versão SEM `WHERE empresa_id` — ou seja, listava os
      // usuários de TODOS os tenants na tela de um tenant específico. Isso
      // vazou dado real em produção (usuários de outras empresas visíveis
      // ao editar um tenant recém-criado). O empresa_id é coluna garantida
      // desde o Sprint 1 (multi-tenant), então essa consulta não deveria
      // falhar por causa dela — mas se falhar por qualquer outro motivo
      // (ex.: coluna opcional divergente entre ambientes, como `criado_em`),
      // o retry abaixo mantém SEMPRE o filtro por tenant, só removendo essa
      // coluna. Nunca removemos o WHERE empresa_id.
      console.error('[admin] getEmpresa: consulta de usuários falhou, tentando novamente sem a coluna criado_em (mantendo o filtro por tenant):', error.message);
      try {
        const [uRows] = await pool.query(
          `SELECT id, nome, email, perfil, ativo
           FROM usuarios WHERE empresa_id = ? ORDER BY perfil DESC, nome ASC`,
          [id]
        );
        usuarios = uRows;
      } catch (error2) {
        // Mesmo a versão mínima falhou. Melhor mostrar a lista vazia (e
        // registrar o erro real para investigar) do que arriscar vazar
        // usuários de outro tenant.
        console.error('[admin] getEmpresa: consulta de usuários falhou mesmo sem criado_em — retornando lista vazia para não vazar dado de outro tenant:', error2.message);
        usuarios = [];
      }
    }

    return res.json({ ...empresa, stats, usuarios });
  } catch (error) {
    console.error('[admin] getEmpresa:', error.message);
    return res.status(500).json({ ok: false, message: 'Erro ao buscar empresa'});
  }
}

/* ─── POST /api/admin/empresas ─────────────────────────────────────────────── */
async function createEmpresa(req, res) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const {
      nome, codigo, plano = 'basico',
      contato_nome, contato_email, contato_telefone,
      subdomain, cor_primaria = '#FF6B4A', logo_url, observacoes,
      admin_nome, admin_email, admin_senha,
    } = req.body || {};

    if (!nome || !admin_nome || !admin_email) {
      await conn.rollback(); conn.release();
      return res.status(400).json({ ok: false, message: 'nome, admin_nome e admin_email são obrigatórios.' });
    }

    // Achado na revisão página a página de 07/09/2026 (item 4,
    // pendencias-revisao-paginas-2026-09.md): só a senha *gerada*
    // automaticamente (gerarSenha()) tinha um padrão de tamanho — uma senha
    // digitada manualmente aqui não passava por nenhuma validação, dava pra
    // criar um tenant com senha de administrador de 1 caractere só. Mesmo
    // padrão de senha do Portal (lib/politicaSenha: 8–72 caracteres, com letra e número).
    if (admin_senha && validarSenha(admin_senha)) {
      await conn.rollback(); conn.release();
      return res.status(400).json({ ok: false, message: validarSenha(admin_senha) });
    }

    // 1. Cria empresa com colunas mínimas garantidas
    const [empResult] = await conn.query(
      'INSERT INTO empresas (nome, ativo) VALUES (?, 1)',
      [nome]
    );
    const empresaId = empResult.insertId;

    // 2. Tenta atualizar colunas do Sprint 4 (ignora se não existirem)
    const planDefaults = { basico: [30, 50], profissional: [100, 300], enterprise: [9999, 9999] };
    const [limU, limT] = planDefaults[plano] || [50, 100];

    let limiteUsuarios = limU, limiteTurmas = limT;
    try {
      const [pl] = await conn.query('SELECT * FROM planos WHERE slug = ? LIMIT 1', [plano]);
      if (pl[0]) { limiteUsuarios = pl[0].limite_usuarios; limiteTurmas = pl[0].limite_turmas; }
    } catch (_) {}

    const opcionais = [
      ['codigo',           codigo           || null],
      ['plano',            plano                   ],
      ['limite_usuarios',  limiteUsuarios          ],
      ['limite_turmas',    limiteTurmas            ],
      ['contato_nome',     contato_nome     || null],
      ['contato_email',    contato_email    || null],
      ['contato_telefone', contato_telefone || null],
      ['subdomain',        subdomain        || null],
      ['cor_primaria',     cor_primaria            ],
      ['logo_url',         logo_url         || null],
      ['observacoes',      observacoes      || null],
    ];

    for (const [col, val] of opcionais) {
      try {
        await conn.query(`UPDATE empresas SET \`${col}\` = ? WHERE id = ?`, [val, empresaId]);
      } catch (_) {}
    }

    // 3. Verifica e-mail duplicado
    const [existe] = await conn.query(
      'SELECT id FROM usuarios WHERE LOWER(email) = LOWER(?) LIMIT 1', [admin_email]
    );
    if (existe.length) {
      await conn.rollback(); conn.release();
      return res.status(409).json({ ok: false, message: `E-mail "${admin_email}" já cadastrado.` });
    }

    // 4. Cria coordenador inicial
    const bcrypt = require('bcryptjs');
    const senhaPlain = admin_senha || gerarSenha();
    const senhaHash  = await bcrypt.hash(senhaPlain, 10);

    let userResult;

    // Tenta com empresa_id (Sprint 1 aplicado)
    try {
      [userResult] = await conn.query(
        `INSERT INTO usuarios (nome, email, senha, perfil, empresa_id, ativo, troca_senha_obrigatoria)
         VALUES (?, ?, ?, 'coordenador', ?, 1, 1)`,
        [admin_nome, admin_email, senhaHash, empresaId]
      );
    } catch (_) {
      // empresa_id ainda não existe — insere sem ela
      [userResult] = await conn.query(
        `INSERT INTO usuarios (nome, email, senha, perfil, ativo, troca_senha_obrigatoria)
         VALUES (?, ?, ?, 'coordenador', 1, 1)`,
        [admin_nome, admin_email, senhaHash]
      );
      // Tenta linkar depois
      try {
        await conn.query('UPDATE usuarios SET empresa_id = ? WHERE id = ?',
          [empresaId, userResult.insertId]);
      } catch (_) {}
    }

    await conn.commit();
    conn.release();

    return res.status(201).json({
      ok: true,
      empresa: { id: empresaId, nome, codigo: codigo || null, plano, ativo: 1 },
      admin: {
        id:               userResult.insertId,
        nome:             admin_nome,
        email:            admin_email,
        perfil:           'coordenador',
        senha_temporaria: senhaPlain,
        aviso:            'O usuário deverá trocar a senha no primeiro acesso.',
      },
    });
  } catch (error) {
    await conn.rollback();
    conn.release();
    console.error('[admin] createEmpresa:', error.message);
    return res.status(500).json({ ok: false, message: 'Erro ao criar empresa'});
  }
}

/* ─── PUT /api/admin/empresas/:id ──────────────────────────────────────────── */
async function updateEmpresa(req, res) {
  try {
    const { id } = req.params;
    const {
      nome, codigo, plano,
      contato_nome, contato_email, contato_telefone,
      subdomain, cor_primaria, logo_url, observacoes,
      custo_hora_treinamento,
    } = req.body || {};

    if (!nome) {
      return res.status(400).json({ ok: false, message: 'Nome é obrigatório.' });
    }

    const planoFinal   = plano || 'basico';
    const colunasFaltantes = [];

    // nome sempre salvo (coluna garantida desde o início)
    await pool.query('UPDATE empresas SET nome = ? WHERE id = ?', [nome, id]);

    // Colunas do Sprint 4 — falham silenciosamente se ainda não existem no banco,
    // mas agora logam o erro para diagnóstico nos logs do Railway.
    const opcionais = [
      ['codigo',           codigo           || null],
      ['plano',            planoFinal              ],
      ['contato_nome',     contato_nome     || null],
      ['contato_email',    contato_email    || null],
      ['contato_telefone', contato_telefone || null],
      ['subdomain',        subdomain        || null],
      ['cor_primaria',     cor_primaria     || '#FF6B4A'],
      ['logo_url',         logo_url         || null],
      ['observacoes',      observacoes      || null],
      ['custo_hora_treinamento', custo_hora_treinamento !== '' && custo_hora_treinamento != null
        ? Number(custo_hora_treinamento) : null],
    ];

    for (const [col, val] of opcionais) {
      try {
        // Usa placeholder ?? para escapar o nome da coluna com segurança
        await pool.query('UPDATE empresas SET ?? = ? WHERE id = ?', [col, val, id]);
      } catch (colErr) {
        console.warn(`[updateEmpresa] coluna "${col}" indisponível: ${colErr.message}`);
        colunasFaltantes.push(col);
      }
    }

    // Atualiza limites conforme plano
    const planoDefs = { basico:[30,50], profissional:[100,300], enterprise:[9999,9999] };
    const [defU, defT] = planoDefs[planoFinal] || [50, 100];
    try {
      const [plRows] = await pool.query(
        'SELECT limite_usuarios, limite_turmas FROM planos WHERE slug = ? LIMIT 1',
        [planoFinal]
      );
      const limU = plRows[0]?.limite_usuarios ?? defU;
      const limT = plRows[0]?.limite_turmas   ?? defT;
      await pool.query(
        'UPDATE empresas SET limite_usuarios = ?, limite_turmas = ? WHERE id = ?',
        [limU, limT, id]
      );
    } catch (limErr) {
      console.warn('[updateEmpresa] limites não salvos:', limErr.message);
    }

    return res.json({
      ok: true,
      colunas_pendentes: colunasFaltantes.length ? colunasFaltantes : undefined,
    });
  } catch (error) {
    console.error('[admin] updateEmpresa:', error.message);
    return res.status(500).json({
      ok: false,
      message: 'Erro ao atualizar empresa'});
  }
}

/* ─── POST /api/admin/empresas/:id/toggle-ativo ────────────────────────────── */
async function toggleAtivo(req, res) {
  try {
    const { id } = req.params;
    const [[emp]] = await pool.query('SELECT ativo FROM empresas WHERE id = ? LIMIT 1', [id]);
    if (!emp) return res.status(404).json({ ok: false, message: 'Empresa não encontrada' });

    const novoAtivo = emp.ativo ? 0 : 1;
    await pool.query('UPDATE empresas SET ativo = ? WHERE id = ?', [novoAtivo, id]);
    return res.json({ ok: true, ativo: novoAtivo });
  } catch (error) {
    console.error('[admin] toggleAtivo:', error.message);
    return res.status(500).json({ ok: false, message: 'Erro ao alterar status'});
  }
}

/* ─── GET /api/admin/planos ────────────────────────────────────────────────── */
async function listPlanos(req, res) {
  try {
    const [rows] = await pool.query(
      'SELECT * FROM planos WHERE ativo = 1 ORDER BY limite_usuarios ASC'
    );
    return res.json(rows.length ? rows : PLANOS_PADRAO);
  } catch (_) {
    return res.json(PLANOS_PADRAO);
  }
}

/* ─── PUT /api/admin/empresas/:id/usuarios/:uid ───────────────────────────────
 * Super Admin ajusta uma conta do tenant: ativar/desativar e/ou trocar o perfil (18/11/2026).
 * Serve para corrigir conta de módulo (R&S, Metodologia, RH, Núcleo) criada no ambiente errado.
 * Nunca mexe em super_admin, nem em conta de outro tenant. Desativar vale na hora; troca de perfil
 * derruba o token antigo da pessoa (ela entra de novo com o perfil novo). */
const PERFIS_VALIDOS = [
  'coordenador', 'supervisor', 'instrutor', 'treinando', 'superintendente', 'coaching', 'metodologia',
  'assistente_treinamento', 'analista_conteudo', 'coordenador_rs', 'gestor_rs',
  'coordenador_nusp', 'analista_nusp', 'gestor_nusp', 'coordenador_rh', 'analista_rh', 'gestor_rh', 'cliente_rh',
];
async function atualizarUsuarioDoTenant(req, res) {
  try {
    const empresaId = Number(req.params.id);
    const uid = Number(req.params.uid);
    if (!Number.isInteger(empresaId) || empresaId <= 0 || !Number.isInteger(uid) || uid <= 0) {
      return res.status(400).json({ ok: false, message: 'Identificação inválida.' });
    }
    const body = req.body || {};
    const [rows] = await pool.query(
      'SELECT id, nome, email, perfil, ativo, super_admin, empresa_id FROM usuarios WHERE id = ? AND empresa_id = ? LIMIT 1',
      [uid, empresaId]
    );
    const alvo = rows[0];
    if (!alvo) return res.status(404).json({ ok: false, message: 'Usuário não encontrado neste tenant.' });
    if (Number(alvo.super_admin || 0) === 1 || String(alvo.perfil || '').toLowerCase() === 'super_admin') {
      return res.status(403).json({ ok: false, message: 'Contas de Super Admin não são alteradas por aqui.' });
    }
    if (Number(alvo.id) === Number(req.user?.id)) {
      return res.status(403).json({ ok: false, message: 'Você não pode alterar a própria conta por aqui.' });
    }
    const sets = [];
    const params = [];
    const mudancas = [];
    if (body.perfil !== undefined) {
      const perfilNovo = String(body.perfil || '').toLowerCase().trim();
      if (!PERFIS_VALIDOS.includes(perfilNovo)) return res.status(400).json({ ok: false, message: 'Perfil inválido.' });
      if (perfilNovo !== String(alvo.perfil || '').toLowerCase()) {
        sets.push('perfil = ?'); params.push(perfilNovo);
        mudancas.push(`perfil de "${alvo.perfil}" para "${perfilNovo}"`);
      }
    }
    if (body.ativo !== undefined) {
      const ativoNovo = body.ativo === true || body.ativo === 1 || body.ativo === '1' ? 1 : 0;
      if (ativoNovo !== Number(alvo.ativo === null ? 1 : alvo.ativo)) {
        sets.push('ativo = ?'); params.push(ativoNovo);
        mudancas.push(ativoNovo ? 'reativou a conta' : 'desativou a conta');
      }
    }
    if (!sets.length) return res.json({ ok: true, alterado: false });
    await pool.query(`UPDATE usuarios SET ${sets.join(', ')} WHERE id = ? AND empresa_id = ?`, [...params, uid, empresaId]);
    try { require('../middlewares/auth').limparCacheConta(uid); } catch (_) {}
    try {
      await require('../services/auditoria').registrarAuditoria({
        usuario: req.user, acao: 'editar', entidade: 'usuario', entidadeId: uid,
        resumo: `Super Admin: ${mudancas.join(' e ')} de "${alvo.nome}" (tenant #${empresaId})`,
        dadosAntes: { perfil: alvo.perfil, ativo: alvo.ativo }, ip: req.ip,
      });
    } catch (_) {}
    return res.json({ ok: true, alterado: true });
  } catch (error) {
    console.error('[admin] atualizarUsuarioDoTenant:', error.message);
    return res.status(500).json({ ok: false, message: 'Erro ao atualizar o usuário.' });
  }
}

module.exports = {
  atualizarUsuarioDoTenant,
  getGlobalStats,
  listEmpresas,
  getEmpresa,
  createEmpresa,
  updateEmpresa,
  toggleAtivo,
  deleteEmpresa,
  listPlanos,
};

/* ─── DELETE /api/admin/empresas/:id ──────────────────────────────────────── */
// Remove o tenant E todos os usuários vinculados.
// Segurança: bloqueia deleção se houver dados reais associados em qualquer
// módulo (não só treinamentos) — evita órfãos em Biblioteca, Oceano do
// Desenvolvimento, Certificados e R&S.
async function deleteEmpresa(req, res) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const { id } = req.params;

    const verificacoes = [
      { tabela: 'treinamentos',             label: 'turma(s) cadastrada(s)' },
      { tabela: 'biblioteca',               label: 'material(is) na Biblioteca' },
      { tabela: 'jornadas_desenvolvimento', label: 'registro(s) no Oceano do Desenvolvimento' },
      { tabela: 'certificados',             label: 'certificado(s) emitido(s)' },
      { tabela: 'rps',                      label: 'requisição(ões) de R&S' },
    ];

    for (const { tabela, label } of verificacoes) {
      const total = await contarTabela(tabela, `WHERE empresa_id = ${Number(id)}`);
      if (total > 0) {
        await conn.rollback(); conn.release();
        return res.status(409).json({
          ok: false,
          message: `Esta empresa possui ${total} ${label}. Desative-a em vez de excluir, ou remova esses registros primeiro.`,
        });
      }
    }

    // Remove usuários do tenant
    await conn.query('DELETE FROM usuarios WHERE empresa_id = ?', [id]);

    // Remove a empresa
    await conn.query('DELETE FROM empresas WHERE id = ?', [id]);

    await conn.commit();
    conn.release();
    return res.json({ ok: true });
  } catch (error) {
    await conn.rollback();
    conn.release();
    console.error('[admin] deleteEmpresa:', error.message);
    return res.status(500).json({ ok: false, message: 'Erro ao excluir empresa'});
  }
}
