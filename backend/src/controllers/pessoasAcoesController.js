/**
 * pessoasAcoesController.js — ações da tela "Localizar pessoa" (03/12/2026). Só coordenação.
 *
 *  PATCH /api/pessoas/:id               → corrigir cadastro (nome, matrícula, CPF, cliente)
 *  POST  /api/pessoas/mesclar           → juntar dois cadastros da mesma pessoa (sem "confirmar" só mostra a prévia)
 *  GET   /api/pessoas/:id/turmas        → turmas da pessoa e se dá para trocar quem está nelas
 *  POST  /api/pessoas/trocar-na-turma   → colocar outra pessoa no lugar de um participante da turma
 *  (excluir cadastro sem histórico continua em pessoasExclusaoController.js)
 *
 * Regras que valem para todas:
 *  - tudo é do ambiente (empresa) de quem chama; pessoa de outro ambiente responde "não encontrada";
 *  - nada é gravado sem "confirmar: true" (mesclar e trocar mostram antes o que vai acontecer);
 *  - tudo roda em transação: se qualquer passo falhar, nada muda;
 *  - tudo fica na auditoria.
 *
 * Por que o nome do participante nas turmas não muda sozinho: presença por aula, certificado, avaliação e prova
 * são ligados ao participante pelo NOME que estava na turma. Reescrever o nome deixaria esse histórico solto.
 */
const pool = require("../lib/db");
const { registrarAuditoria } = require("../services/auditoria");
const { matriculaParaComparar, normalizarCpf } = require("../services/pessoasService");

const ROTULOS = {
  treinamento_participantes: "participação em turma",
  usuarios: "conta de acesso",
  avaliacoes_treinandos: "avaliação respondida",
  respostas_avaliativas: "prova/NPS respondido",
  jornada_participantes: "jornada de desenvolvimento",
  coaching_individual: "coaching individual",
  pessoas_metodologia: "perfil de Metodologia",
  dados_bancarios_colaborador: "dados bancários",
  celula_baby_pessoas: "célula baby",
  oficina_inscricoes: "inscrição na Oficina de Talentos",
  oficina_certificados: "certificado da Oficina",
  prova_papel_resultados: "prova em papel",
  trilha_participantes: "trilha de desenvolvimento",
  nusp_acolhimentos: "acolhimento do Núcleo",
  nusp_participacoes: "participação em ação do Núcleo",
  nusp_pesquisa_respostas: "resposta de pesquisa do Núcleo",
  rh_canguru_novatos: "acompanhamento Canguru (RH)",
};
const rotulo = (tabela) => ROTULOS[tabela] || tabela;

let cacheTabelas = null;
// Todas as tabelas que guardam o id da pessoa (a lista vem do próprio banco, então tabela nova entra sozinha).
async function tabelasComPessoaId(conn) {
  if (cacheTabelas) return cacheTabelas;
  const [rows] = await conn.query(
    `SELECT c.table_name AS tabela
       FROM information_schema.columns c
       JOIN information_schema.tables x ON x.table_schema = c.table_schema AND x.table_name = c.table_name
      WHERE c.table_schema = DATABASE() AND c.column_name = 'pessoa_id'
        AND x.table_type = 'BASE TABLE' AND c.table_name <> 'pessoas'
      ORDER BY c.table_name`
  );
  cacheTabelas = rows.map((r) => String(r.tabela || r.TABLE_NAME)).filter((t) => /^[A-Za-z0-9_]+$/.test(t));
  return cacheTabelas;
}

async function contar(conn, sql, params) {
  try {
    const [[l]] = await conn.query(sql, params);
    return Number(l?.n || 0);
  } catch (e) {
    if (e && (e.code === "ER_NO_SUCH_TABLE" || e.code === "ER_BAD_FIELD_ERROR")) return 0;
    throw e;
  }
}

function pessoaVisivel(p) {
  return { id: p.id, nome: p.nome, matricula: p.matricula || null, cpf: p.cpf || null, cliente: p.cliente || null, status_identidade: p.status_identidade };
}

async function carregar(conn, id, empresaId) {
  const [rows] = await conn.query(`SELECT * FROM pessoas WHERE id = ? AND empresa_id = ? LIMIT 1`, [id, empresaId]);
  return rows[0] || null;
}

function idValido(v) {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : 0;
}

/* ─────────────── Corrigir cadastro ─────────────── */

async function corrigir(req, res) {
  const id = idValido(req.params.id);
  if (!id) return res.status(400).json({ ok: false, message: "Id inválido." });
  if (!req.empresaId) return res.status(400).json({ ok: false, message: "Ambiente não identificado." });

  const corpo = req.body || {};
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const atual = await carregar(conn, id, req.empresaId);
    if (!atual) { await conn.rollback(); return res.status(404).json({ ok: false, message: "Pessoa não encontrada." }); }

    const novo = {};
    if ("nome" in corpo) {
      const nome = String(corpo.nome || "").replace(/\s+/g, " ").trim();
      if (!nome) { await conn.rollback(); return res.status(400).json({ ok: false, message: "O nome não pode ficar em branco." }); }
      if (nome.length > 255) { await conn.rollback(); return res.status(400).json({ ok: false, message: "Nome grande demais (máximo 255 letras)." }); }
      novo.nome = nome;
    }
    if ("matricula" in corpo) {
      const m = String(corpo.matricula ?? "").trim();
      if (m.length > 100) { await conn.rollback(); return res.status(400).json({ ok: false, message: "Matrícula grande demais." }); }
      novo.matricula = m || null;
    }
    if ("cpf" in corpo) {
      const bruto = String(corpo.cpf ?? "").trim();
      if (bruto) {
        const cpf = normalizarCpf(bruto);
        if (!cpf || String(cpf).length !== 11) { await conn.rollback(); return res.status(400).json({ ok: false, message: "CPF inválido: informe os 11 números." }); }
        novo.cpf = String(cpf);
      } else {
        novo.cpf = null;
      }
    }
    if ("cliente" in corpo) {
      const c = String(corpo.cliente ?? "").replace(/\s+/g, " ").trim();
      if (c.length > 255) { await conn.rollback(); return res.status(400).json({ ok: false, message: "Cliente grande demais." }); }
      novo.cliente = c || null;
    }

    // Só o que realmente mudou.
    const mudou = {};
    for (const k of Object.keys(novo)) {
      if (String(novo[k] ?? "") !== String(atual[k] ?? "")) mudou[k] = novo[k];
    }
    if (!Object.keys(mudou).length) {
      await conn.rollback();
      return res.json({ ok: true, alterado: false, pessoa: pessoaVisivel(atual) });
    }

    // CPF já é de outra pessoa do ambiente?
    if (mudou.cpf) {
      const [outras] = await conn.query(`SELECT id, nome, matricula, cliente FROM pessoas WHERE empresa_id = ? AND cpf = ? AND id <> ? LIMIT 1`, [req.empresaId, mudou.cpf, id]);
      if (outras.length) {
        await conn.rollback();
        return res.status(409).json({
          ok: false,
          message: `Este CPF já é de "${outras[0].nome}" (cadastro nº ${outras[0].id}). Se é a mesma pessoa, use "Mesclar" em vez de corrigir.`,
          conflito: outras[0],
        });
      }
    }
    // Matrícula já é de outra pessoa do mesmo cliente (ou sem cliente)? Mesma regra que bloqueia a inclusão em turma.
    const matriculaFinal = "matricula" in mudou ? mudou.matricula : atual.matricula;
    const clienteFinal = "cliente" in mudou ? mudou.cliente : atual.cliente;
    if (("matricula" in mudou || "cliente" in mudou) && matriculaFinal) {
      const chave = matriculaParaComparar(matriculaFinal);
      const [mesmas] = await conn.query(
        `SELECT id, nome, matricula, cliente FROM pessoas
          WHERE empresa_id = ? AND id <> ? AND matricula IS NOT NULL AND TRIM(matricula) <> ''
            AND ( UPPER(TRIM(matricula)) = ? OR UPPER(TRIM(LEADING '0' FROM TRIM(matricula))) = ? )`,
        [req.empresaId, id, chave, chave]
      );
      const cli = String(clienteFinal || "").trim().toLowerCase();
      const choque = mesmas.find((o) => {
        if (matriculaParaComparar(o.matricula) !== chave) return false;
        const oc = String(o.cliente || "").trim().toLowerCase();
        return !cli || !oc || oc === cli;
      });
      if (choque) {
        await conn.rollback();
        return res.status(409).json({
          ok: false,
          message: `A matrícula ${matriculaFinal} já é de "${choque.nome}"${choque.cliente ? ` (${choque.cliente})` : ""} — cadastro nº ${choque.id}. Se é a mesma pessoa, use "Mesclar".`,
          conflito: choque,
        });
      }
    }

    const sets = [];
    const params = [];
    for (const [k, v] of Object.entries(mudou)) { sets.push(`${k} = ?`); params.push(v); }
    if ("cpf" in mudou) sets.push(mudou.cpf ? "status_identidade = 'confirmada'" : "status_identidade = 'provisoria'");
    params.push(id, req.empresaId);
    await conn.query(`UPDATE pessoas SET ${sets.join(", ")} WHERE id = ? AND empresa_id = ?`, params);

    // Matrícula e CPF também são copiados nas linhas das turmas (relatórios e exportações leem dali).
    // O nome NÃO é copiado: o histórico da turma é ligado a ele (ver cabeçalho).
    // 30/12/2026: a matrícula só é copiada nas linhas que tinham a matrícula ANTIGA da pessoa (ou nenhuma). Linha com
    // outra matrícula pertence a outra pessoa que ficou ligada a este cadastro por engano; sobrescrevê-la espalharia o
    // erro pelas turmas. Essas linhas ficam como estão e são contadas na resposta para a coordenação conferir.
    const escopoTurma = `pessoa_id = ? AND treinamento_id IN (SELECT id FROM treinamentos WHERE empresa_id = ?)`;
    let linhasTurma = 0;
    let linhasOutraMatricula = 0;
    if ("matricula" in mudou) {
      const antiga = matriculaParaComparar(atual.matricula);
      const vazia = `(matricula IS NULL OR TRIM(matricula) = '')`;
      const dela = antiga ? ` OR UPPER(TRIM(matricula)) = ? OR UPPER(TRIM(LEADING '0' FROM TRIM(matricula))) = ?` : "";
      const extra = antiga ? [antiga, antiga] : [];
      const [up] = await conn.query(
        `UPDATE treinamento_participantes SET matricula = ? WHERE ${escopoTurma} AND (${vazia}${dela})`,
        [mudou.matricula, id, req.empresaId, ...extra]
      );
      linhasTurma += up.affectedRows;
      const [[sobra]] = await conn.query(
        `SELECT COUNT(*) AS n FROM treinamento_participantes WHERE ${escopoTurma} AND NOT (${vazia}${dela})
            AND UPPER(TRIM(COALESCE(matricula, ''))) <> UPPER(TRIM(?))`,
        [id, req.empresaId, ...extra, mudou.matricula || ""]
      );
      linhasOutraMatricula = Number(sobra.n) || 0;
    }
    if ("cpf" in mudou) {
      const [up] = await conn.query(`UPDATE treinamento_participantes SET cpf = ? WHERE ${escopoTurma}`, [mudou.cpf, id, req.empresaId]);
      if (!("matricula" in mudou)) linhasTurma += up.affectedRows;
    }
    await conn.commit();

    const depois = await carregar(pool, id, req.empresaId);
    registrarAuditoria({
      usuario: req.user, acao: "editar", entidade: "pessoa", entidadeId: id,
      resumo: `${req.user?.nome || "Alguém"} corrigiu o cadastro de "${atual.nome}": ${Object.keys(mudou).join(", ")}`,
      dadosAntes: pessoaVisivel(atual), dadosDepois: pessoaVisivel(depois), ip: req.ip,
    });
    return res.json({ ok: true, alterado: true, pessoa: pessoaVisivel(depois), linhas_de_turma_atualizadas: linhasTurma, linhas_de_turma_com_outra_matricula: linhasOutraMatricula, nome_nas_turmas_mantido: "nome" in mudou });
  } catch (e) {
    try { await conn.rollback(); } catch {}
    console.error("[pessoas.corrigir]", e.message || e);
    return res.status(500).json({ ok: false, message: "Erro ao corrigir o cadastro. Nada foi alterado." });
  } finally {
    conn.release();
  }
}

/* ─────────────── Mesclar ─────────────── */

async function mesclar(req, res) {
  const manterId = idValido(req.body?.manter_id);
  const removerId = idValido(req.body?.remover_id);
  const confirmar = req.body?.confirmar === true;
  if (!manterId || !removerId) return res.status(400).json({ ok: false, message: "Informe o cadastro que fica e o que será juntado a ele." });
  if (manterId === removerId) return res.status(400).json({ ok: false, message: "Escolha dois cadastros diferentes." });
  if (!req.empresaId) return res.status(400).json({ ok: false, message: "Ambiente não identificado." });

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const manter = await carregar(conn, manterId, req.empresaId);
    const remover = await carregar(conn, removerId, req.empresaId);
    if (!manter || !remover) { await conn.rollback(); return res.status(404).json({ ok: false, message: "Pessoa não encontrada." }); }

    const bloqueios = [];
    if (manter.cpf && remover.cpf && manter.cpf !== remover.cpf) {
      bloqueios.push("Os dois cadastros têm CPF diferente — então não são a mesma pessoa. Corrija o CPF errado antes de mesclar.");
    }
    // Mesma turma nos dois cadastros: juntar deixaria a pessoa duas vezes na lista.
    const [emComum] = await conn.query(
      `SELECT DISTINCT t.id, t.tema FROM treinamento_participantes a
         JOIN treinamento_participantes b ON b.treinamento_id = a.treinamento_id AND b.pessoa_id = ?
         JOIN treinamentos t ON t.id = a.treinamento_id
        WHERE a.pessoa_id = ? AND t.empresa_id = ? LIMIT 10`,
      [removerId, manterId, req.empresaId]
    );
    if (emComum.length) {
      bloqueios.push(`Os dois estão na mesma turma (${emComum.map((t) => `nº ${t.id} ${t.tema}`).join("; ")}). Tire um deles da turma antes de mesclar.`);
    }
    const bancariosA = await contar(conn, `SELECT COUNT(*) AS n FROM dados_bancarios_colaborador WHERE pessoa_id = ?`, [manterId]);
    const bancariosB = await contar(conn, `SELECT COUNT(*) AS n FROM dados_bancarios_colaborador WHERE pessoa_id = ?`, [removerId]);
    if (bancariosA && bancariosB) {
      bloqueios.push("Os dois cadastros têm dados bancários. Apague os dados do cadastro que será removido antes de mesclar.");
    }

    // Move tudo do cadastro removido para o que fica, tabela por tabela. Registro igual nos dois (chave única) trava só aquela tabela.
    const movimentos = [];
    if (!bloqueios.length) {
      const tabelas = await tabelasComPessoaId(conn);
      let i = 0;
      for (const tabela of tabelas) {
        i += 1;
        const sp = `sp_mesclar_${i}`;
        await conn.query(`SAVEPOINT ${sp}`);
        try {
          const [up] = await conn.query(`UPDATE \`${tabela}\` SET pessoa_id = ? WHERE pessoa_id = ?`, [manterId, removerId]);
          if (up.affectedRows > 0) movimentos.push({ tabela, rotulo: rotulo(tabela), linhas: up.affectedRows });
        } catch (e) {
          if (e && e.code === "ER_DUP_ENTRY") {
            await conn.query(`ROLLBACK TO SAVEPOINT ${sp}`);
            bloqueios.push(`Os dois cadastros têm o mesmo registro em "${rotulo(tabela)}". Resolva isso antes de mesclar.`);
          } else {
            throw e;
          }
        }
      }
    }

    const resultado = {
      nome: manter.nome,
      matricula: manter.matricula || remover.matricula || null,
      cpf: manter.cpf || remover.cpf || null,
      cliente: manter.cliente || remover.cliente || null,
    };
    const avisos = [];
    if (manter.matricula && remover.matricula && matriculaParaComparar(manter.matricula) !== matriculaParaComparar(remover.matricula)) {
      avisos.push(`A matrícula ${remover.matricula} do cadastro removido deixa de existir; fica a ${manter.matricula}.`);
    }
    if (manter.cliente && remover.cliente && String(manter.cliente).trim().toLowerCase() !== String(remover.cliente).trim().toLowerCase()) {
      avisos.push(`O cliente do cadastro removido (${remover.cliente}) deixa de existir; fica ${manter.cliente}.`);
    }
    avisos.push("Nas turmas, o nome e a matrícula continuam como estavam (a presença e o certificado dependem deles). O que muda é a pessoa a que cada linha pertence.");

    const base = {
      ok: true,
      manter: pessoaVisivel(manter),
      remover: pessoaVisivel(remover),
      movimentos,
      resultado,
      avisos,
      bloqueios,
      pode_mesclar: bloqueios.length === 0,
    };

    if (!confirmar || bloqueios.length) {
      await conn.rollback(); // prévia: nada é gravado
      return res.json({ ...base, simulacao: true, mesclado: false });
    }

    // Execução: apaga o cadastro duplicado (liberando o CPF dele) e completa o que ficou.
    await conn.query(`DELETE FROM pessoas WHERE id = ? AND empresa_id = ?`, [removerId, req.empresaId]);
    const sets = [];
    const params = [];
    if (!manter.cpf && remover.cpf) { sets.push("cpf = ?", "status_identidade = 'confirmada'"); params.push(remover.cpf); }
    if (!manter.matricula && remover.matricula) { sets.push("matricula = ?"); params.push(remover.matricula); }
    if (!manter.cliente && remover.cliente) { sets.push("cliente = ?"); params.push(remover.cliente); }
    for (const campo of ["operacao", "data_admissao"]) {
      if (campo in manter && (manter[campo] === null || manter[campo] === "") && remover[campo]) { sets.push(`${campo} = ?`); params.push(remover[campo]); }
    }
    if (sets.length) await conn.query(`UPDATE pessoas SET ${sets.join(", ")} WHERE id = ? AND empresa_id = ?`, [...params, manterId, req.empresaId]);
    await conn.commit();

    registrarAuditoria({
      usuario: req.user, acao: "mesclar", entidade: "pessoa", entidadeId: manterId,
      resumo: `${req.user?.nome || "Alguém"} mesclou o cadastro nº ${removerId} ("${remover.nome}") no nº ${manterId} ("${manter.nome}"): ${movimentos.map((m) => `${m.linhas} ${m.rotulo}`).join(", ") || "sem vínculos"}`,
      dadosAntes: { manter: pessoaVisivel(manter), removido: pessoaVisivel(remover), movimentos },
      dadosDepois: { id: manterId, ...resultado },
      ip: req.ip,
    });
    return res.json({ ...base, simulacao: false, mesclado: true });
  } catch (e) {
    try { await conn.rollback(); } catch {}
    console.error("[pessoas.mesclar]", e.message || e);
    return res.status(500).json({ ok: false, message: "Erro ao mesclar. Nada foi alterado." });
  } finally {
    conn.release();
  }
}

/* ─────────────── Trocar quem está na turma ─────────────── */

// O que impede de trocar: tudo que já foi registrado em nome desse participante na turma.
async function historicoDoParticipante(conn, tp) {
  const bloqueios = [];
  const marcar = (n, texto) => { if (n > 0) bloqueios.push(`${texto} (${n})`); };
  if (String(tp.status_presenca || "pendente") !== "pendente") marcar(1, "presença já lançada");
  if (tp.desistencia_em) marcar(1, "desistência registrada");
  const nome = tp.nome;
  const t = tp.treinamento_id;
  marcar(await contar(conn, `SELECT COUNT(*) AS n FROM presencas WHERE treinamento_id = ? AND treinando_nome = ? AND status <> 'pendente'`, [t, nome]), "presença lançada");
  marcar(await contar(conn, `SELECT COUNT(*) AS n FROM presenca_aulas WHERE treinamento_id = ? AND treinando_nome = ? AND status <> 'pendente'`, [t, nome]), "presença por aula lançada");
  marcar(await contar(conn, `SELECT COUNT(*) AS n FROM certificados WHERE treinamento_id = ? AND usuario_nome = ?`, [t, nome]), "certificado emitido");
  marcar(await contar(conn, `SELECT COUNT(*) AS n FROM avaliacoes WHERE treinamento_id = ? AND treinando_nome = ?`, [t, nome]), "avaliação");
  marcar(await contar(conn, `SELECT COUNT(*) AS n FROM avaliacoes_treinandos WHERE treinamento_id = ? AND treinando_nome = ?`, [t, nome]), "avaliação respondida");
  marcar(await contar(conn, `SELECT COUNT(*) AS n FROM respostas_avaliativas WHERE treinamento_id = ? AND treinando_nome = ?`, [t, nome]), "prova/NPS respondido");
  marcar(await contar(conn, `SELECT COUNT(*) AS n FROM conteudo_tbt_dispensas WHERE treinamento_id = ? AND usuario_nome = ?`, [t, nome]), "dispensa de TBT");
  return bloqueios;
}

async function turmasDaPessoa(req, res) {
  try {
    const id = idValido(req.params.id);
    if (!id) return res.status(400).json({ ok: false, message: "Id inválido." });
    if (!req.empresaId) return res.status(400).json({ ok: false, message: "Ambiente não identificado." });
    const pessoa = await carregar(pool, id, req.empresaId);
    if (!pessoa) return res.status(404).json({ ok: false, message: "Pessoa não encontrada." });
    const [linhas] = await pool.query(
      `SELECT tp.id AS participante_id, tp.treinamento_id, tp.nome, tp.status_presenca, tp.desistencia_em,
              t.tema, t.cliente, COALESCE(t.data_inicio, t.data) AS data
         FROM treinamento_participantes tp
         JOIN treinamentos t ON t.id = tp.treinamento_id
        WHERE tp.pessoa_id = ? AND t.empresa_id = ?
        ORDER BY COALESCE(t.data_inicio, t.data) DESC, tp.id DESC
        LIMIT 100`,
      [id, req.empresaId]
    );
    const turmas = [];
    for (const l of linhas) {
      const bloqueios = await historicoDoParticipante(pool, l);
      turmas.push({
        participante_id: l.participante_id, treinamento_id: l.treinamento_id, tema: l.tema, cliente: l.cliente,
        data: l.data, nome_na_turma: l.nome, pode_trocar: bloqueios.length === 0, motivos: bloqueios,
      });
    }
    return res.json({ ok: true, pessoa: pessoaVisivel(pessoa), turmas });
  } catch (e) {
    console.error("[pessoas.turmas]", e.message || e);
    return res.status(500).json({ ok: false, message: "Erro ao listar as turmas da pessoa." });
  }
}

async function trocarNaTurma(req, res) {
  const participanteId = idValido(req.body?.participante_id);
  const destinoId = idValido(req.body?.pessoa_destino_id);
  const confirmar = req.body?.confirmar === true;
  if (!participanteId || !destinoId) return res.status(400).json({ ok: false, message: "Informe o participante e a pessoa que entra no lugar dele." });
  if (!req.empresaId) return res.status(400).json({ ok: false, message: "Ambiente não identificado." });

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [tps] = await conn.query(
      `SELECT tp.*, t.tema, t.cliente AS cliente_turma FROM treinamento_participantes tp
         JOIN treinamentos t ON t.id = tp.treinamento_id
        WHERE tp.id = ? AND t.empresa_id = ? LIMIT 1`,
      [participanteId, req.empresaId]
    );
    const tp = tps[0];
    const destino = await carregar(conn, destinoId, req.empresaId);
    if (!tp || !destino) { await conn.rollback(); return res.status(404).json({ ok: false, message: "Participante ou pessoa não encontrados." }); }
    if (Number(tp.pessoa_id) === destinoId) { await conn.rollback(); return res.status(400).json({ ok: false, message: "Essa pessoa já é a deste participante." }); }

    const bloqueios = await historicoDoParticipante(conn, tp);
    const [jaNaTurma] = await conn.query(
      `SELECT id FROM treinamento_participantes WHERE treinamento_id = ? AND (pessoa_id = ? OR nome = ?) LIMIT 1`,
      [tp.treinamento_id, destinoId, destino.nome]
    );
    if (jaNaTurma.length) bloqueios.unshift(`${destino.nome} já está nesta turma.`);

    const base = {
      ok: true,
      turma: { id: tp.treinamento_id, tema: tp.tema },
      sai: { participante_id: tp.id, nome: tp.nome, matricula: tp.matricula || null, pessoa_id: tp.pessoa_id || null },
      entra: pessoaVisivel(destino),
      bloqueios,
      pode_trocar: bloqueios.length === 0,
    };
    if (!confirmar || bloqueios.length) {
      await conn.rollback();
      return res.json({ ...base, simulacao: true, trocado: false });
    }

    await conn.query(
      `UPDATE treinamento_participantes SET pessoa_id = ?, nome = ?, matricula = ?, cpf = ?, cliente = COALESCE(?, cliente) WHERE id = ?`,
      [destinoId, destino.nome, destino.matricula || null, destino.cpf || null, destino.cliente || null, tp.id]
    );
    // Linhas "pendente" já criadas para o nome antigo (chamada por aula) passam a ser da nova pessoa.
    for (const sql of [
      `UPDATE presencas SET treinando_nome = ? WHERE treinamento_id = ? AND treinando_nome = ? AND status = 'pendente'`,
      `UPDATE presenca_aulas SET treinando_nome = ? WHERE treinamento_id = ? AND treinando_nome = ? AND status = 'pendente'`,
    ]) {
      try { await conn.query(sql, [destino.nome, tp.treinamento_id, tp.nome]); }
      catch (e) { if (!(e && (e.code === "ER_NO_SUCH_TABLE" || e.code === "ER_BAD_FIELD_ERROR"))) throw e; }
    }
    await conn.commit();

    registrarAuditoria({
      usuario: req.user, acao: "editar", entidade: "treinamento_participante", entidadeId: tp.id,
      resumo: `${req.user?.nome || "Alguém"} trocou "${tp.nome}" por "${destino.nome}" na turma nº ${tp.treinamento_id} (${tp.tema})`,
      dadosAntes: base.sai, dadosDepois: { pessoa_id: destinoId, nome: destino.nome, matricula: destino.matricula || null },
      ip: req.ip,
    });
    return res.json({ ...base, simulacao: false, trocado: true });
  } catch (e) {
    try { await conn.rollback(); } catch {}
    console.error("[pessoas.trocarNaTurma]", e.message || e);
    return res.status(500).json({ ok: false, message: "Erro ao trocar a pessoa na turma. Nada foi alterado." });
  } finally {
    conn.release();
  }
}

module.exports = { corrigir, mesclar, turmasDaPessoa, trocarNaTurma };
