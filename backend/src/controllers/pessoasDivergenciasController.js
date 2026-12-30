/**
 * pessoasDivergenciasController.js — relatório de divergências do Cadastro Único (30/12/2026).
 *
 *  GET /api/pessoas/divergencias[?formato=xlsx]   (coordenador / assistente_treinamento) — SÓ LEITURA
 *
 * Por que existe: a turma guarda uma CÓPIA do nome e da matrícula de cada participante e o cadastro de
 * pessoas guarda a verdade atual. Com o tempo (correção, mesclagem, reimportação) as duas ficam diferentes,
 * e o instrutor vê na turma a matrícula de uma pessoa com o nome de outra. Este relatório lista:
 *   (a) linhas de turma cuja matrícula é DIFERENTE da matrícula do cadastro da pessoa ligada;
 *   (b) pessoas ligadas a linhas de turma com NOMES que não se parecem entre si (possível fusão de homônimos).
 * Não altera nada: a coordenação confere cada caso e corrige em "Localizar pessoa".
 */
const pool = require("../lib/db");
const { matriculaParaComparar, nomesParecidos } = require("../services/pessoasService");
const { registrarAuditoria } = require("../services/auditoria");

const LIMITE = 2000;

async function levantar(empresaId) {
  const [linhas] = await pool.query(
    `SELECT tp.id AS linha_id, tp.treinamento_id, tp.nome AS nome_turma, tp.matricula AS matricula_turma,
            tp.pessoa_id, t.tema AS turma, t.cliente, COALESCE(t.data_inicio, t.data) AS inicio,
            p.nome AS nome_cadastro, p.matricula AS matricula_cadastro
       FROM treinamento_participantes tp
       JOIN treinamentos t ON t.id = tp.treinamento_id
       JOIN pessoas p ON p.id = tp.pessoa_id AND p.empresa_id = t.empresa_id
      WHERE t.empresa_id = ?
      ORDER BY COALESCE(t.data_inicio, t.data) DESC, t.id DESC, tp.id`,
    [empresaId]
  );

  const matriculaDiferente = [];
  const nomesPorPessoa = new Map();
  for (const l of linhas) {
    const mc = matriculaParaComparar(l.matricula_cadastro);
    const mt = matriculaParaComparar(l.matricula_turma);
    if (mc && mt && mc !== mt) {
      matriculaDiferente.push({
        pessoa_id: l.pessoa_id, turma_id: l.treinamento_id, turma: l.turma, cliente: l.cliente || "", inicio: l.inicio || null,
        nome_turma: l.nome_turma, matricula_turma: l.matricula_turma, nome_cadastro: l.nome_cadastro, matricula_cadastro: l.matricula_cadastro,
      });
    }
    if (!nomesPorPessoa.has(l.pessoa_id)) nomesPorPessoa.set(l.pessoa_id, { cadastro: l.nome_cadastro, matricula: l.matricula_cadastro, nomes: new Map() });
    const reg = nomesPorPessoa.get(l.pessoa_id);
    const n = String(l.nome_turma || "").trim();
    if (!n) continue;
    if (!reg.nomes.has(n)) reg.nomes.set(n, { turmas: 0 });
    reg.nomes.get(n).turmas += 1;
  }

  const nomesDiferentes = [];
  for (const [pessoaId, reg] of nomesPorPessoa) {
    const lista = [...reg.nomes.keys()];
    if (lista.length < 2) continue;
    // Grupos de nomes "parecidos" (ignora caixa/acento/abreviação por inclusão de palavras)
    const grupos = [];
    for (const n of lista) {
      const g = grupos.find((gr) => gr.some((o) => nomesParecidos(o, n)));
      if (g) g.push(n); else grupos.push([n]);
    }
    if (grupos.length < 2) continue;
    nomesDiferentes.push({
      pessoa_id: pessoaId, nome_cadastro: reg.cadastro, matricula_cadastro: reg.matricula,
      nomes: lista.map((n) => `${n} (${reg.nomes.get(n).turmas})`).join(" | "),
    });
  }
  return { matriculaDiferente, nomesDiferentes };
}

async function divergencias(req, res) {
  try {
    const empresaId = req.empresaId;
    if (!empresaId) return res.status(400).json({ ok: false, message: "Empresa não identificada." });
    const { matriculaDiferente, nomesDiferentes } = await levantar(empresaId);
    const resumo = {
      linhas_matricula_diferente: matriculaDiferente.length,
      pessoas_matricula_diferente: new Set(matriculaDiferente.map((m) => m.pessoa_id)).size,
      pessoas_nomes_diferentes: nomesDiferentes.length,
    };

    if (String(req.query.formato || "").toLowerCase() === "xlsx") {
      const { novoWorkbook, adicionarTabela } = require("../lib/excelExport");
      const wb = novoWorkbook();
      adicionarTabela(wb, {
        nomeAba: "Matrícula da turma x cadastro",
        colunas: [
          { titulo: "Cadastro nº", chave: "pessoa_id", largura: 12, formato: "inteiro" },
          { titulo: "Turma nº", chave: "turma_id", largura: 10, formato: "inteiro" },
          { titulo: "Turma", chave: "turma", largura: 32 },
          { titulo: "Cliente", chave: "cliente", largura: 18 },
          { titulo: "Início", chave: "inicio", largura: 12, formato: "data" },
          { titulo: "Nome na turma", chave: "nome_turma", largura: 34 },
          { titulo: "Matrícula na turma", chave: "matricula_turma", largura: 18 },
          { titulo: "Nome no cadastro", chave: "nome_cadastro", largura: 34 },
          { titulo: "Matrícula no cadastro", chave: "matricula_cadastro", largura: 20 },
        ],
        linhas: matriculaDiferente,
      });
      adicionarTabela(wb, {
        nomeAba: "Pessoa com nomes diferentes",
        colunas: [
          { titulo: "Cadastro nº", chave: "pessoa_id", largura: 12, formato: "inteiro" },
          { titulo: "Nome no cadastro", chave: "nome_cadastro", largura: 34 },
          { titulo: "Matrícula no cadastro", chave: "matricula_cadastro", largura: 20 },
          { titulo: "Nomes que aparecem nas turmas (qtde de turmas)", chave: "nomes", largura: 90 },
        ],
        linhas: nomesDiferentes,
      });
      const buf = await wb.xlsx.writeBuffer();
      registrarAuditoria({
        usuario: req.user, acao: "exportar", entidade: "pessoa", entidadeId: null,
        resumo: `${req.user?.nome || "Alguém"} exportou as divergências de matrícula/nome entre turmas e cadastro (${resumo.linhas_matricula_diferente} linha(s), ${resumo.pessoas_nomes_diferentes} pessoa(s) com nomes diferentes)`,
        ip: req.ip,
      });
      res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
      res.setHeader("Content-Disposition", 'attachment; filename="divergencias-matriculas-turmas.xlsx"');
      return res.send(Buffer.from(buf));
    }

    return res.json({
      ok: true, resumo,
      matricula_diferente: matriculaDiferente.slice(0, LIMITE),
      nomes_diferentes: nomesDiferentes.slice(0, LIMITE),
      cortado: matriculaDiferente.length > LIMITE || nomesDiferentes.length > LIMITE,
    });
  } catch (e) {
    console.error("[pessoas.divergencias]", e.message || e);
    return res.status(500).json({ ok: false, message: "Erro ao levantar as divergências." });
  }
}

module.exports = { divergencias };
