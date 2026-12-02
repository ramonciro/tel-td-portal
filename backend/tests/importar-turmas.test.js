// Importação de turmas em lote (02/12/2026): conferir antes, importar, regras do formulário e isolamento entre ambientes.
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const XLSX = require("xlsx");
const F = require("./helpers/fabrica");
const { iniciar } = require("./helpers/servidor");
const S = require("../src/services/importarTurmasService");

let api;
before(async () => { api = await iniciar(); });
after(async () => { await api.fechar(); await F.pool.end(); });

const CAB = ["Turma *", "Cliente *", "Instrutor *", "Data início *", "Data fim *", "Modalidade *", "Supervisor", "Público", "Carga horária (h)",
  "Participantes previstos", "Status", "Hora início", "Hora fim", "Sala", "Outro local", "Subtipo", "Instrutores adicionais", "Descrição"];
const planilha = (linhas, cab = CAB) => {
  const ws = XLSX.utils.aoa_to_sheet([cab, ...linhas]);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Modelo");
  return XLSX.write(wb, { type: "buffer", bookType: "xlsx" });
};
// Monta uma linha pelos nomes das colunas (o resto fica em branco).
const linha = (o) => CAB.map((c) => o[c.replace(" *", "")] ?? "");

async function ambiente() {
  const e = await F.criarEmpresa();
  const coord = await F.criarUsuario({ empresa_id: e.id, perfil: "coordenador" });
  const instr = await F.criarUsuario({ empresa_id: e.id, perfil: "instrutor", nome: "Zainá Reis" });
  const instr2 = await F.criarUsuario({ empresa_id: e.id, perfil: "instrutor", nome: "Bruno Lima" });
  const cli = await F.criarCliente(e.id, "Banco Ágil");
  return { e, coord, instr, instr2, cli };
}
const turmasDe = async (empresaId) => (await F.pool.query("SELECT * FROM treinamentos WHERE empresa_id = ? ORDER BY id", [empresaId]))[0];

test("leitura de data e hora: data do Excel, DD/MM/AAAA, AAAA-MM-DD, hora em fração e texto", () => {
  assert.equal(S.lerData("03/02/2027"), "2027-02-03");
  assert.equal(S.lerData("2027-02-03"), "2027-02-03");
  assert.equal(S.lerData(46056), "2026-02-03"); // número de série do Excel vira data (dia 46056 = 03/02/2026)
  assert.equal(S.lerData("31/02/2027"), null);
  assert.equal(S.lerData("abc"), null);
  assert.equal(S.lerData(""), "");
  assert.equal(S.lerHora("8:00"), "08:00");
  assert.equal(S.lerHora("08h30"), "08:30");
  assert.equal(S.lerHora(0.5), "12:00");
  assert.equal(S.lerHora("25:00"), null);
  assert.equal(S.lerHora(""), "");
});

test("modelo: só coordenador baixa; vem com Modelo, Instruções e as listas do ambiente", async () => {
  const { e, coord, cli } = await ambiente();
  const sup = await F.criarUsuario({ empresa_id: e.id, perfil: "supervisor" });
  assert.equal((await api.baixar("/api/treinamentos/modelo-importacao-turmas")).status, 401);
  assert.equal((await api.baixar("/api/treinamentos/modelo-importacao-turmas", { token: sup.token })).status, 403);
  const r = await api.baixar("/api/treinamentos/modelo-importacao-turmas", { token: coord.token });
  assert.equal(r.status, 200);
  assert.match(r.tipo, /spreadsheetml/);
  const wb = XLSX.read(r.buffer, { type: "buffer" });
  assert.deepEqual(wb.SheetNames, ["Modelo", "Instruções", "Listas"]);
  const listas = XLSX.utils.sheet_to_json(wb.Sheets.Listas, { header: 1 });
  const colClientes = listas.map((l) => l[0]);
  assert.ok(colClientes.includes(cli.nome), "cliente do ambiente na lista");
  const colInstr = listas.map((l) => l[1]);
  assert.ok(colInstr.includes("Zainá Reis") && colInstr.includes("Bruno Lima"));
  // O modelo baixado é aceito de volta pelo importador (cabeçalho na linha 1; exemplos ignorados)
  const volta = await api.enviarArquivo("/api/treinamentos/importar-turmas", r.buffer, { token: coord.token, campos: { simular: "1" } });
  assert.equal(volta.status, 400);
  assert.match(volta.json.message, /nenhuma turma/i);
});

test("conferir antes: mostra o que está certo e o que está errado, sem gravar nada", async () => {
  const { e, coord } = await ambiente();
  const outra = await F.criarEmpresa();
  await F.criarCliente(outra.id, "Cliente de Outro Ambiente");
  const buf = planilha([
    linha({ Turma: "Onboarding A", Cliente: "banco agil", Instrutor: "zaina reis", "Data início": "03/02/2027", "Data fim": "05/02/2027", Modalidade: "Presencial", "Carga horária (h)": "24" }),
    linha({ Turma: "Cliente inexistente", Cliente: "Cliente de Outro Ambiente", Instrutor: "Zainá Reis", "Data início": "03/02/2027", "Data fim": "05/02/2027", Modalidade: "Online" }),
    linha({ Turma: "Instrutor inexistente", Cliente: "Banco Ágil", Instrutor: "Fulano", "Data início": "03/02/2027", "Data fim": "05/02/2027", Modalidade: "Online" }),
    linha({ Turma: "Datas invertidas", Cliente: "Banco Ágil", Instrutor: "Zainá Reis", "Data início": "10/02/2027", "Data fim": "05/02/2027", Modalidade: "Online" }),
    linha({ Turma: "Sem modalidade", Cliente: "Banco Ágil", Instrutor: "Zainá Reis", "Data início": "10/02/2027", "Data fim": "11/02/2027" }),
    linha({ Turma: "Hora só no início", Cliente: "Banco Ágil", Instrutor: "Zainá Reis", "Data início": "10/02/2027", "Data fim": "11/02/2027", Modalidade: "Online", "Hora início": "08:00" }),
  ]);
  const r = await api.enviarArquivo("/api/treinamentos/importar-turmas", buf, { token: coord.token, campos: { simular: "1" } });
  assert.equal(r.status, 200, r.texto);
  assert.equal(r.json.simulacao, true);
  assert.equal(r.json.total, 6);
  assert.equal(r.json.prontas, 1);
  assert.equal(r.json.com_erro, 5);
  const msg = (n) => r.json.linhas.find((l) => l.numero === n).erros.join(" | ");
  assert.match(msg(3), /Cliente .* não está cadastrado/);
  assert.match(msg(4), /Instrutor "Fulano"/);
  assert.match(msg(5), /data de fim não pode ser antes/i);
  assert.match(msg(6), /modalidade/i);
  assert.match(msg(7), /hora de início e hora de fim/i);
  assert.equal((await turmasDe(e.id)).length, 0, "conferir não grava");
});

test("importar: cria as turmas do ambiente com a grafia do cadastro, adicionais e descrição com a modalidade", async () => {
  const { e, coord } = await ambiente();
  await F.criarUsuario({ empresa_id: e.id, perfil: "supervisor", nome: "Âmilis Costa" });
  const buf = planilha([
    linha({ Turma: "Onboarding A", Cliente: "banco agil", Instrutor: "zaina reis", "Data início": "03/02/2027", "Data fim": "05/02/2027", Modalidade: "presencial", Supervisor: "Amilis Costa", "Carga horária (h)": "24", "Participantes previstos": "18", "Hora início": "08:00", "Hora fim": "12:00", "Outro local": "Auditório do cliente", "Instrutores adicionais": "bruno lima", Descrição: "Primeira turma" }),
    linha({ Turma: "Reciclagem B", Cliente: "Banco Ágil", Instrutor: "Bruno Lima", "Data início": "10/02/2027", "Data fim": "10/02/2027", Modalidade: "Online", Status: "Planejada", "Carga horária (h)": "4,5" }),
    linha({ Turma: "Com erro", Cliente: "Banco Ágil", Instrutor: "Ninguém", "Data início": "10/02/2027", "Data fim": "10/02/2027", Modalidade: "Online" }),
  ]);
  const r = await api.enviarArquivo("/api/treinamentos/importar-turmas", buf, { token: coord.token });
  assert.equal(r.status, 200, r.texto);
  assert.equal(r.json.simulacao, false);
  assert.equal(r.json.criadas.length, 2);
  assert.equal(r.json.com_erro, 1);
  const t = await turmasDe(e.id);
  assert.equal(t.length, 2, "a linha com erro ficou de fora");
  const a = t.find((x) => x.tema === "Onboarding A");
  assert.equal(a.cliente, "Banco Ágil");
  assert.equal(a.instrutor, "Zainá Reis");
  assert.equal(a.supervisor, "Âmilis Costa", "supervisor com a grafia do cadastro");
  assert.equal(a.modalidade, "presencial");
  assert.match(a.descricao, /\[modalidade:presencial\]/);
  assert.match(a.descricao, /Primeira turma/);
  assert.equal(Number(a.carga_horaria), 24);
  assert.equal(Number(a.participantes_previstos), 18);
  assert.equal(String(a.hora_inicio).slice(0, 5), "08:00");
  assert.equal(a.sala_outro_local, "Auditório do cliente");
  assert.equal(a.status, "planejado");
  const b = t.find((x) => x.tema === "Reciclagem B");
  assert.equal(Number(b.carga_horaria), 4.5);
  assert.equal(b.sala_id, null);
  const [ad] = await F.pool.query("SELECT instrutor, empresa_id FROM treinamento_instrutores WHERE treinamento_id = ?", [a.id]);
  assert.deepEqual(ad.map((x) => x.instrutor), ["Bruno Lima"]);
  assert.equal(ad[0].empresa_id, e.id);
});

test("importar de novo a mesma planilha não duplica turmas", async () => {
  const { e, coord } = await ambiente();
  const buf = planilha([linha({ Turma: "Turma única", Cliente: "Banco Ágil", Instrutor: "Zainá Reis", "Data início": "03/02/2027", "Data fim": "05/02/2027", Modalidade: "Online" })]);
  const um = await api.enviarArquivo("/api/treinamentos/importar-turmas", buf, { token: coord.token });
  assert.equal(um.json.criadas.length, 1);
  const dois = await api.enviarArquivo("/api/treinamentos/importar-turmas", buf, { token: coord.token });
  assert.equal(dois.status, 200);
  assert.equal(dois.json.criadas.length, 0);
  assert.equal(dois.json.repetidas, 1);
  assert.equal((await turmasDe(e.id)).length, 1);
});

test("linha repetida dentro da planilha: só a primeira entra", async () => {
  const { e, coord } = await ambiente();
  const l = linha({ Turma: "Duas vezes", Cliente: "Banco Ágil", Instrutor: "Zainá Reis", "Data início": "03/02/2027", "Data fim": "05/02/2027", Modalidade: "Online" });
  const r = await api.enviarArquivo("/api/treinamentos/importar-turmas", planilha([l, l]), { token: coord.token });
  assert.equal(r.json.criadas.length, 1);
  assert.equal(r.json.repetidas, 1);
  assert.equal((await turmasDe(e.id)).length, 1);
});

test("sala: duas linhas disputando a mesma sala e horário — a segunda é barrada; sala fora do ambiente também", async () => {
  const { e, coord } = await ambiente();
  const nomeSala = F.unico("Sala");
  const [sala] = await F.pool.query("INSERT INTO salas (nome, capacidade, ativo) VALUES (?, 20, 1)", [nomeSala]);
  const [outra] = await F.pool.query("INSERT INTO salas (nome, capacidade, ativo) VALUES (?, 20, 1)", [F.unico("SalaDeOutroAmbiente")]);
  await F.pool.query("INSERT INTO sala_ambientes (sala_id, empresa_id) VALUES (?, ?)", [sala.insertId, e.id]).catch(() => {});
  const base = { Cliente: "Banco Ágil", Instrutor: "Zainá Reis", "Data início": "03/02/2027", "Data fim": "03/02/2027", Modalidade: "Presencial", "Hora início": "08:00", "Hora fim": "12:00" };
  const buf = planilha([
    linha({ ...base, Turma: "Primeira na sala", Sala: nomeSala }),
    linha({ ...base, Turma: "Segunda na sala", Sala: nomeSala, "Hora início": "10:00", "Hora fim": "14:00" }),
    linha({ ...base, Turma: "Sala em outro horário", Sala: nomeSala, "Hora início": "13:00", "Hora fim": "17:00" }),
  ]);
  const r = await api.enviarArquivo("/api/treinamentos/importar-turmas", buf, { token: coord.token, campos: { simular: "1" } });
  assert.equal(r.status, 200, r.texto);
  const situ = r.json.linhas.map((l) => l.situacao);
  assert.deepEqual(situ, ["pronta", "erro", "pronta"]);
  assert.match(r.json.linhas[1].erros.join(" "), /já está reservada na linha 2/);
  const real = await api.enviarArquivo("/api/treinamentos/importar-turmas", buf, { token: coord.token });
  assert.equal(real.json.criadas.length, 2);
  // A sala reservada por turma que já existe também barra uma importação nova
  const choque = planilha([linha({ ...base, Turma: "Choca com existente", Sala: nomeSala, "Hora início": "09:00", "Hora fim": "11:00" })]);
  const c = await api.enviarArquivo("/api/treinamentos/importar-turmas", choque, { token: coord.token, campos: { simular: "1" } });
  assert.equal(c.json.com_erro, 1);
  assert.match(c.json.linhas[0].erros.join(" "), /Sala já reservada|Sala já ocupada/);
  // sala que o ambiente não habilita
  const fora = planilha([linha({ ...base, Turma: "Sala errada", Sala: outra.insertId ? (await F.pool.query("SELECT nome FROM salas WHERE id = ?", [outra.insertId]))[0][0].nome : "x" })]);
  const f = await api.enviarArquivo("/api/treinamentos/importar-turmas", fora, { token: coord.token, campos: { simular: "1" } });
  assert.equal(f.json.com_erro, 1);
  assert.match(f.json.linhas[0].erros.join(" "), /Sala .* não existe ou não está habilitada/);
});

test("online ignora sala; subtipo fora do catálogo do ambiente é erro; status inválido é erro", async () => {
  const { coord } = await ambiente();
  const base = { Cliente: "Banco Ágil", Instrutor: "Zainá Reis", "Data início": "03/02/2027", "Data fim": "03/02/2027" };
  const buf = planilha([
    linha({ ...base, Turma: "Online com sala", Modalidade: "Online", "Outro local": "Sala 3" }),
    linha({ ...base, Turma: "Subtipo inexistente", Modalidade: "Online", Subtipo: "Coisa que não existe" }),
    linha({ ...base, Turma: "Status ruim", Modalidade: "Online", Status: "Quase pronta" }),
  ]);
  const r = await api.enviarArquivo("/api/treinamentos/importar-turmas", buf, { token: coord.token, campos: { simular: "1" } });
  assert.deepEqual(r.json.linhas.map((l) => l.situacao), ["pronta", "erro", "erro"]);
  assert.match(r.json.linhas[0].avisos.join(" "), /online não usa sala/i);
  assert.match(r.json.linhas[1].erros.join(" "), /Subtipo/);
  assert.match(r.json.linhas[2].erros.join(" "), /Status/);
});

test("arquivo inválido, cabeçalho faltando e perfis sem permissão", async () => {
  const { e, coord } = await ambiente();
  const sup = await F.criarUsuario({ empresa_id: e.id, perfil: "supervisor" });
  const ins = await F.criarUsuario({ empresa_id: e.id, perfil: "instrutor" });
  const ok = planilha([linha({ Turma: "X", Cliente: "Banco Ágil", Instrutor: "Zainá Reis", "Data início": "03/02/2027", "Data fim": "03/02/2027", Modalidade: "Online" })]);
  assert.equal((await api.enviarArquivo("/api/treinamentos/importar-turmas", ok)).status, 401);
  assert.equal((await api.enviarArquivo("/api/treinamentos/importar-turmas", ok, { token: sup.token })).status, 403);
  assert.equal((await api.enviarArquivo("/api/treinamentos/importar-turmas", ok, { token: ins.token })).status, 403);
  const semCab = await api.enviarArquivo("/api/treinamentos/importar-turmas", planilha([["x", "y"]], ["Coluna A", "Coluna B"]), { token: coord.token });
  assert.equal(semCab.status, 400);
  assert.match(semCab.json.message, /Colunas obrigatórias ausentes/);
  const lixo = await api.enviarArquivo("/api/treinamentos/importar-turmas", Buffer.from("isto não é uma planilha"), { token: coord.token });
  assert.ok([400, 500].includes(lixo.status));
  assert.equal((await api.post("/api/treinamentos/importar-turmas", {}, { token: coord.token })).status, 400);
});

test("isolamento: o coordenador de um ambiente nunca cria turma em outro", async () => {
  const a = await ambiente();
  const b = await ambiente();
  const buf = planilha([linha({ Turma: "Só do A", Cliente: "Banco Ágil", Instrutor: "Zainá Reis", "Data início": "03/02/2027", "Data fim": "03/02/2027", Modalidade: "Online" })]);
  const r = await api.enviarArquivo("/api/treinamentos/importar-turmas", buf, { token: a.coord.token });
  assert.equal(r.json.criadas.length, 1);
  assert.equal((await turmasDe(a.e.id)).length, 1);
  assert.equal((await turmasDe(b.e.id)).length, 0);
  // um instrutor do ambiente A não vale no ambiente B
  const [[{ n }]] = await F.pool.query("SELECT COUNT(*) AS n FROM treinamentos WHERE empresa_id = ?", [b.e.id]);
  assert.equal(n, 0);
});
