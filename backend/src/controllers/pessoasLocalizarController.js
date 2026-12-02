/**
 * pessoasLocalizarController.js — "Localizar pessoa" (02/12/2026).
 *
 * Problema: ao incluir alguém numa turma, o portal recusa quando a matrícula/CPF já é
 * de outra pessoa ("A matrícula 153109 já está cadastrada para …") ou quando há mais de uma
 * pessoa com o mesmo nome. Só que o cadastro de pessoas (`pessoas`) não é a Gestão de
 * Usuários (`usuarios`): quem só participa de treinamento não tem conta, então não aparece
 * lá — e a busca da turma esconde pessoas de outros clientes. Faltava um lugar para a
 * coordenação achar essa pessoa.
 *
 *  GET /api/pessoas/localizar?q=   → nome, matrícula (com ou sem zeros à esquerda) ou CPF;
 *                                    mostra cliente, turmas, conta de acesso e quem mais tem
 *                                    a mesma matrícula.
 *  GET /api/pessoas/repetidas      → matrículas que aparecem em mais de uma pessoa, separando
 *                                    "provável duplicidade" (nomes parecidos) de "pessoas
 *                                    diferentes com a mesma matrícula" (as que bloqueiam).
 *
 * Só leitura, sempre filtrada por empresa (ambiente). Sem o recorte por cliente da turma:
 * a coordenação precisa ver a pessoa mesmo quando ela é de outro cliente.
 * CPF segue a régua do restante do portal: sem acesso, vem mascarado.
 */
const pool = require("../lib/db");
const { matriculaParaComparar, nomesParecidos } = require("../services/pessoasService");
const { podeVerCpf, mascararCpf } = require("./pessoasController");

const LIMITE_BUSCA = 30;
const LIMITE_GRUPOS = 300;

function escaparLike(texto) {
  return String(texto).replace(/[\\%_]/g, "\\$&");
}

function lista(ids) {
  return ids.length ? ids : [0];
}

// Turmas e conta de acesso de um conjunto de pessoas (duas consultas, sem laço por pessoa).
async function detalhesDe(ids, empresaId) {
  if (!ids.length) return { turmas: new Map(), contas: new Map() };
  const [turmas] = await pool.query(
    `SELECT tp.pessoa_id, COUNT(*) AS n, MAX(COALESCE(t.data_inicio, t.data)) AS ultima
       FROM treinamento_participantes tp
       JOIN treinamentos t ON t.id = tp.treinamento_id
      WHERE tp.pessoa_id IN (?) AND t.empresa_id = ?
      GROUP BY tp.pessoa_id`,
    [lista(ids), empresaId]
  );
  const [contas] = await pool.query(
    `SELECT pessoa_id, id, email, perfil, ativo FROM usuarios WHERE pessoa_id IN (?) AND empresa_id = ?`,
    [lista(ids), empresaId]
  );
  return {
    turmas: new Map(turmas.map((t) => [Number(t.pessoa_id), { n: Number(t.n), ultima: t.ultima || null }])),
    contas: new Map(contas.map((c) => [Number(c.pessoa_id), { id: c.id, email: c.email, perfil: c.perfil, ativo: !!c.ativo }])),
  };
}

function montarItem(p, podeCpf, det) {
  const t = det.turmas.get(Number(p.id));
  return {
    id: p.id,
    nome: p.nome,
    matricula: p.matricula || null,
    cliente: p.cliente || null,
    status_identidade: p.status_identidade,
    cpf: p.cpf ? (podeCpf ? p.cpf : mascararCpf(p.cpf)) : null,
    turmas: t ? t.n : 0,
    ultima_turma: t ? t.ultima : null,
    conta: det.contas.get(Number(p.id)) || null,
  };
}

// Pessoas do ambiente cuja matrícula (normalizada) está em `chaves`.
async function pessoasComMatriculas(chaves, empresaId) {
  if (!chaves.length) return [];
  const [rows] = await pool.query(
    `SELECT id, nome, cpf, matricula, cliente, status_identidade
       FROM pessoas
      WHERE empresa_id = ? AND matricula IS NOT NULL AND TRIM(matricula) <> ''
        AND ( UPPER(TRIM(matricula)) IN (?) OR UPPER(TRIM(LEADING '0' FROM TRIM(matricula))) IN (?) )`,
    [empresaId, chaves, chaves]
  );
  return rows.filter((r) => chaves.includes(matriculaParaComparar(r.matricula)));
}

async function localizar(req, res) {
  try {
    if (!req.empresaId) return res.status(400).json({ ok: false, message: "Ambiente não identificado." });
    const termo = String(req.query.q || "").trim();
    if (termo.length < 2) return res.json({ ok: true, itens: [], termo });

    const digitos = termo.replace(/\D/g, "");
    const condicoes = ["nome LIKE ?"];
    const params = [`%${escaparLike(termo)}%`];

    // Matrícula: uma palavra só, comparada sem zeros à esquerda (0153109 = 153109).
    if (!/\s/.test(termo)) {
      const chave = matriculaParaComparar(termo);
      if (chave) {
        condicoes.push("UPPER(TRIM(matricula)) = ?", "UPPER(TRIM(LEADING '0' FROM TRIM(matricula))) = ?");
        params.push(termo.toUpperCase(), chave);
      }
    }
    // CPF completo (com ou sem pontuação).
    if (digitos.length === 11) {
      condicoes.push("cpf = ?");
      params.push(digitos);
    }

    const [rows] = await pool.query(
      `SELECT id, nome, cpf, matricula, cliente, status_identidade
         FROM pessoas
        WHERE empresa_id = ? AND (${condicoes.join(" OR ")})
        ORDER BY nome ASC
        LIMIT ${LIMITE_BUSCA}`,
      [req.empresaId, ...params]
    );

    // Quem mais tem a mesma matrícula de cada resultado (mesmo fora da busca).
    const chaves = [...new Set(rows.map((r) => matriculaParaComparar(r.matricula)).filter(Boolean))];
    const comMesmaMatricula = await pessoasComMatriculas(chaves, req.empresaId);

    const ids = [...new Set([...rows, ...comMesmaMatricula].map((p) => Number(p.id)))];
    const det = await detalhesDe(ids, req.empresaId);
    const podeCpf = podeVerCpf(req.user?.perfil);

    const itens = rows.map((p) => {
      const chave = matriculaParaComparar(p.matricula);
      const outras = chave
        ? comMesmaMatricula.filter((o) => Number(o.id) !== Number(p.id) && matriculaParaComparar(o.matricula) === chave)
        : [];
      return {
        ...montarItem(p, podeCpf, det),
        mesma_matricula: outras.map((o) => ({
          ...montarItem(o, podeCpf, det),
          nome_parecido: nomesParecidos(o.nome, p.nome),
        })),
      };
    });

    return res.json({ ok: true, itens, termo, limite: LIMITE_BUSCA, pode_ter_mais: rows.length >= LIMITE_BUSCA });
  } catch (error) {
    console.error("[pessoasLocalizar]", error.message || error);
    return res.status(500).json({ ok: false, message: "Erro ao localizar pessoas." });
  }
}

async function repetidas(req, res) {
  try {
    if (!req.empresaId) return res.status(400).json({ ok: false, message: "Ambiente não identificado." });
    const filtroCliente = String(req.query.cliente || "").trim();

    const [rows] = await pool.query(
      `SELECT id, nome, cpf, matricula, cliente, status_identidade
         FROM pessoas
        WHERE empresa_id = ? AND matricula IS NOT NULL AND TRIM(matricula) <> ''`,
      [req.empresaId]
    );

    const grupos = new Map();
    for (const p of rows) {
      const chave = matriculaParaComparar(p.matricula);
      if (!chave) continue;
      if (!grupos.has(chave)) grupos.set(chave, []);
      grupos.get(chave).push(p);
    }

    let repetidos = [...grupos.entries()].filter(([, v]) => v.length > 1);
    if (filtroCliente) {
      const alvo = filtroCliente.toLowerCase();
      repetidos = repetidos.filter(([, v]) => v.some((p) => String(p.cliente || "").trim().toLowerCase() === alvo));
    }

    const ids = [...new Set(repetidos.flatMap(([, v]) => v.map((p) => Number(p.id))))];
    const det = await detalhesDe(ids, req.empresaId);
    const podeCpf = podeVerCpf(req.user?.perfil);

    const saida = repetidos.map(([chave, membros]) => {
      const todosParecidos = membros.every((m) => nomesParecidos(m.nome, membros[0].nome));
      return {
        matricula: chave,
        tipo: todosParecidos ? "provavel_duplicidade" : "pessoas_diferentes",
        pessoas: membros
          .map((m) => montarItem(m, podeCpf, det))
          .sort((a, b) => b.turmas - a.turmas || a.id - b.id),
      };
    });
    // Primeiro as que bloqueiam (nomes diferentes), depois as prováveis duplicidades; dentro de cada, as maiores.
    saida.sort((a, b) =>
      (a.tipo === b.tipo ? 0 : a.tipo === "pessoas_diferentes" ? -1 : 1) ||
      b.pessoas.length - a.pessoas.length ||
      String(a.matricula).localeCompare(String(b.matricula), "pt-BR", { numeric: true })
    );

    return res.json({
      ok: true,
      total: saida.length,
      pessoas_diferentes: saida.filter((g) => g.tipo === "pessoas_diferentes").length,
      provavel_duplicidade: saida.filter((g) => g.tipo === "provavel_duplicidade").length,
      grupos: saida.slice(0, LIMITE_GRUPOS),
      cortado: saida.length > LIMITE_GRUPOS,
    });
  } catch (error) {
    console.error("[pessoasRepetidas]", error.message || error);
    return res.status(500).json({ ok: false, message: "Erro ao listar matrículas repetidas." });
  }
}

module.exports = { localizar, repetidas };
