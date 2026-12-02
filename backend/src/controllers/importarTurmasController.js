/**
 * importarTurmasController.js — Importação de turmas em lote (02/12/2026).
 *
 *   GET  /api/treinamentos/modelo-importacao-turmas   → planilha-modelo (.xlsx) com listas do ambiente
 *   POST /api/treinamentos/importar-turmas            → multipart `arquivo`; `simular=1` só confere, sem gravar
 *
 * Só a coordenação importa (criar turma já é do coordenador/supervisor/instrutor; o lote é tarefa de coordenação).
 * A criação passa pelas mesmas regras do formulário "Nova turma": ver importarTurmasService.js.
 */
const pool = require("../lib/db");
const { registrarAuditoria } = require("../services/auditoria");
const S = require("../services/importarTurmasService");

// Mesmas colunas que o CRUD de /api/treinamentos grava na criação (index.js) — sem rp_id e necessidade_id, que se ligam depois.
const CAMPOS_GRAVADOS = [
  "tema", "cliente", "instrutor", "carga_horaria", "participantes", "participantes_previstos", "publico", "status",
  "descricao", "data", "data_inicio", "data_fim", "supervisor", "hora_inicio", "hora_fim", "sala_id",
  "sala_outro_local", "subtipo", "modalidade",
];

const erro = (res, status, message) => res.status(status).json({ ok: false, message, error: message });

function criarImportador({ sanitizar, aposCriar }) {
  async function baixarModelo(req, res) {
    try {
      const empresaId = req.empresaId;
      if (!empresaId) return erro(res, 400, "Entre em um ambiente para baixar o modelo.");
      const ctx = await S.carregarContexto(empresaId);
      const { novoWorkbook, estilizarCabecalho } = require("../lib/excelExport");
      const wb = novoWorkbook();
      // Ordem das abas: Modelo, Instruções, Listas (criadas já na ordem final; o preenchimento vem depois).
      const ws = wb.addWorksheet("Modelo", { views: [{ state: "frozen", ySplit: 1 }] });
      const wsInfo = wb.addWorksheet("Instruções");
      const wsListas = wb.addWorksheet("Listas");

      // Aba "Listas": os nomes exatos do ambiente (alimentam as listas suspensas da aba Modelo).
      const listas = [
        ["Clientes", ctx.listas.clientes], ["Instrutores", ctx.listas.instrutores], ["Supervisores", ctx.listas.supervisores],
        ["Modalidades", ["Online", "Presencial"]], ["Status", ["Planejada", "Em andamento", "Concluída", "Cancelada"]],
        ["Salas", ctx.listas.salas], ["Subtipos", ctx.listas.subtipos],
      ];
      listas.forEach(([titulo, itens], c) => {
        wsListas.getColumn(c + 1).width = 30;
        wsListas.getCell(1, c + 1).value = titulo;
        itens.forEach((nome, r) => { wsListas.getCell(r + 2, c + 1).value = nome; });
      });
      estilizarCabecalho(wsListas, 1, listas.length);
      const faixa = (indice) => {
        const n = Math.max(listas[indice][1].length, 1) + 1;
        const letra = String.fromCharCode(65 + indice);
        return `Listas!$${letra}$2:$${letra}$${n}`;
      };

      ws.columns = S.COLUNAS.map((c) => ({ width: c.largura }));
      S.COLUNAS.forEach((c, i) => { ws.getCell(1, i + 1).value = c.titulo; });
      estilizarCabecalho(ws, 1, S.COLUNAS.length);
      const col = (chave) => S.COLUNAS.findIndex((c) => c.chave === chave) + 1;

      // Duas linhas de exemplo (começam com "(Exemplo)": o importador as ignora de qualquer jeito).
      const exemploCliente = ctx.listas.clientes[0] || "Nome do cliente";
      const exemploInstrutor = ctx.listas.instrutores[0] || "Nome do instrutor";
      const exemplos = [
        { tema: "(Exemplo) Onboarding Atendimento - Turma 01", cliente: exemploCliente, instrutor: exemploInstrutor, data_inicio: "03/02/2027", data_fim: "07/02/2027", modalidade: "Presencial", carga_horaria: "40", participantes: "20", status: "Planejada", hora_inicio: "08:00", hora_fim: "12:00", sala: ctx.listas.salas[0] || "" },
        { tema: "(Exemplo) Reciclagem Qualidade", cliente: exemploCliente, instrutor: exemploInstrutor, data_inicio: "10/02/2027", data_fim: "10/02/2027", modalidade: "Online", carga_horaria: "4", participantes: "15" },
      ];
      exemplos.forEach((ex, idx) => {
        S.COLUNAS.forEach((c, i) => { ws.getCell(2 + idx, i + 1).value = ex[c.chave] ?? ""; });
        ws.getRow(2 + idx).font = { italic: true, color: { argb: "FF64748B" } };
      });

      // Datas e horas como TEXTO (DD/MM/AAAA, HH:MM): o Excel não troca o formato nem o dia/mês.
      const ate = 2 + 200;
      for (let r = 2; r <= ate; r += 1) {
        for (const k of ["data_inicio", "data_fim", "hora_inicio", "hora_fim"]) ws.getCell(r, col(k)).numFmt = "@";
        const lista = (chave, indice) => { ws.getCell(r, col(chave)).dataValidation = { type: "list", allowBlank: true, formulae: [faixa(indice)], showErrorMessage: false }; };
        lista("cliente", 0); lista("instrutor", 1); lista("supervisor", 2); lista("modalidade", 3); lista("status", 4); lista("sala", 5); lista("subtipo", 6);
      }
      ws.getCell(1, col("tema")).note = "* obrigatório. Cada linha vira uma turma.";
      ws.getCell(1, col("instrutores_adicionais")).note = "Mais de um instrutor na mesma turma (TBT): separe os nomes com ponto e vírgula.";
      ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: S.COLUNAS.length } };

      wsInfo.columns = [{ width: 110 }];
      const linhas = [
        { texto: "Como preencher esta planilha", bold: true, size: 13 },
        { texto: `Modelo do ambiente — gerado com os clientes, instrutores, salas e subtipos cadastrados hoje (aba "Listas").`, size: 10, color: "FF64748B" },
        { texto: "" },
        { texto: "Cada linha da aba \"Modelo\" vira uma turma. Apague as duas linhas de exemplo (as que começam com \"(Exemplo)\" são ignoradas, de qualquer forma)." },
        { texto: "Obrigatórias: Turma, Cliente, Instrutor, Data início, Data fim e Modalidade. O resto é opcional." },
        { texto: "Cliente e Instrutor: escreva como no cadastro (maiúscula e acento não importam). O instrutor precisa ser um usuário com perfil Instrutor, ativo, deste ambiente." },
        { texto: "Datas: DD/MM/AAAA (ex.: 03/02/2027). Horas: HH:MM (ex.: 08:00). Hora início e hora fim vão juntas, ou as duas ficam em branco." },
        { texto: "Modalidade: Online ou Presencial. Turma online não usa sala." },
        { texto: "Sala: uma das salas da aba \"Listas\" (as habilitadas no ambiente). Se for um local fora do cadastro, deixe Sala em branco e escreva em \"Outro local\"." },
        { texto: "Status: Planejada (padrão), Em andamento, Concluída ou Cancelada." },
        { texto: "Subtipo: um dos subtipos da aba \"Listas\" (catálogo do ambiente)." },
        { texto: "Instrutores adicionais (TBT): nomes separados por ponto e vírgula; cada um precisa ser instrutor cadastrado." },
        { texto: "Supervisor: se o nome for igual ao de um supervisor cadastrado (mesmo sem acento), o portal grava a grafia do cadastro." },
        { texto: "" },
        { texto: "Como funciona", bold: true, color: "FFB45309" },
        { texto: "1) Envie a planilha em \"Conferir antes\": o portal lê tudo e mostra, linha a linha, o que vai ser criado e o que está com problema. Nada é gravado." },
        { texto: "2) Corrija o que for preciso (pode reenviar a mesma planilha quantas vezes quiser) e clique em \"Importar\"." },
        { texto: `3) Cada turma passa pelas mesmas regras do formulário \"Nova turma\": conflito de sala, horário, subtipo, supervisor do cadastro. O cronograma de aulas é gerado como numa turma criada pela tela.` },
        { texto: `Turma com o mesmo nome, cliente e data de início de uma que já existe não é criada de novo. Limite: ${S.MAX_LINHAS} turmas por planilha.` },
      ];
      linhas.forEach((l, idx) => {
        const cell = wsInfo.getCell(idx + 1, 1);
        cell.value = l.texto;
        cell.font = { bold: !!l.bold, size: l.size || 11, color: l.color ? { argb: l.color } : undefined };
        cell.alignment = { wrapText: true, vertical: "top" };
      });

      const buf = await wb.xlsx.writeBuffer();
      res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
      res.setHeader("Content-Disposition", 'attachment; filename="modelo_importacao_turmas.xlsx"');
      return res.send(Buffer.from(buf));
    } catch (e) {
      console.error("[importar-turmas] modelo:", e.message || e);
      return erro(res, 500, "Erro ao gerar o modelo de importação de turmas.");
    }
  }

  async function importar(req, res) {
    try {
      const empresaId = req.empresaId;
      if (!empresaId) return erro(res, 400, "Entre em um ambiente para importar turmas.");
      if (!req.file) return erro(res, 400, "Arquivo Excel não enviado.");

      let lido;
      try { lido = S.lerPlanilha(req.file.buffer); }
      catch (e) { return erro(res, 400, "Não consegui ler o arquivo. Envie uma planilha .xlsx."); }
      if (lido.cabecalhosFaltando.length) return erro(res, 400, `Colunas obrigatórias ausentes: ${lido.cabecalhosFaltando.join(", ")}. Use o modelo para baixar a planilha.`);
      if (!lido.linhas.length) return erro(res, 400, "A planilha não tem nenhuma turma para importar.");
      if (lido.linhas.length > S.MAX_LINHAS) return erro(res, 400, `A planilha tem ${lido.linhas.length} linhas; o máximo é ${S.MAX_LINHAS} por vez. Divida em duas.`);

      const simular = String(req.body?.simular || "") === "1";
      const resultados = await S.validarLinhas(lido.linhas, { empresaId, req, sanitizar });
      const prontas = resultados.filter((r) => r.situacao === "pronta");
      const resumo = {
        total: resultados.length, prontas: prontas.length,
        repetidas: resultados.filter((r) => r.situacao === "repetida").length,
        com_erro: resultados.filter((r) => r.situacao === "erro").length,
        colunas_ignoradas: lido.desconhecidos,
      };
      const publico = (r) => ({ numero: r.numero, situacao: r.situacao, erros: r.erros, avisos: r.avisos, resumo: r.resumo });

      if (simular) return res.json({ ok: true, simulacao: true, ...resumo, linhas: resultados.map(publico) });

      // Gravação: só as linhas prontas. Cada uma é revalidada na hora (uma sala ocupada por uma linha anterior desta mesma
      // planilha, por exemplo, derruba a seguinte em vez de gravar em duplicidade).
      const criadas = [];
      const falhas = [];
      for (const r of prontas) {
        try {
          let dados = (await sanitizar({ ...r.dados }, req, { operation: "create", antes: null })) || r.dados;
          dados = { ...dados, empresa_id: empresaId };
          const cols = [...CAMPOS_GRAVADOS, "empresa_id"].filter((c) => Object.prototype.hasOwnProperty.call(dados, c));
          const [ins] = await pool.query(
            `INSERT INTO treinamentos (${cols.join(", ")}) VALUES (${cols.map(() => "?").join(", ")})`,
            cols.map((c) => dados[c])
          );
          const id = ins.insertId;
          for (const nome of r.adicionais) {
            await pool.query(
              "INSERT INTO treinamento_instrutores (empresa_id, treinamento_id, instrutor, criado_por) VALUES (?, ?, ?, ?)",
              [empresaId, id, nome, req.user?.nome || null]
            );
          }
          registrarAuditoria({
            usuario: req.user, acao: "criar", entidade: "treinamento", entidadeId: id,
            resumo: `Criou o treinamento "${dados.tema}" (${dados.cliente}) por importação em lote`,
            dadosDepois: dados, ip: req.ip,
          });
          if (aposCriar) {
            try { await aposCriar({ id, data: dados }); }
            catch (e) { console.error(`[importar-turmas] cronograma da turma #${id}:`, e.message || e); }
          }
          criadas.push({ numero: r.numero, id, tema: dados.tema, cliente: dados.cliente });
        } catch (e) {
          console.error(`[importar-turmas] linha ${r.numero}:`, e.message || e);
          falhas.push({ numero: r.numero, tema: r.resumo.tema, mensagem: e.status ? e.message : "Não foi possível gravar esta linha." });
        }
      }

      if (criadas.length) {
        registrarAuditoria({
          usuario: req.user, acao: "importar", entidade: "treinamento", entidadeId: null,
          resumo: `${req.user?.nome || "Alguém"} importou ${criadas.length} turma(s) em lote (${resumo.com_erro} com erro e ${resumo.repetidas} repetida(s) ficaram de fora)`,
          ip: req.ip,
        });
      }
      return res.json({
        ok: true, simulacao: false, ...resumo, criadas, falhas,
        linhas: resultados.map(publico),
      });
    } catch (e) {
      console.error("[importar-turmas] importar:", e.message || e);
      return erro(res, 500, "Erro ao importar as turmas. Confira a planilha e tente de novo.");
    }
  }

  return { baixarModelo, importar };
}

module.exports = { criarImportador, CAMPOS_GRAVADOS };
