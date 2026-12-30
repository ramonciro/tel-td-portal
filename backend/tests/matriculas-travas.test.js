// Pacote 31 (30/12/2026): travas contra matrícula trocada na turma.
//  - CPF da linha é de uma pessoa com OUTRA matrícula e OUTRO nome → recusa (antes renomeava em silêncio);
//  - "corrigir" não espalha a matrícula para linhas de turma que tinham outra matrícula;
//  - relatório de divergências (turma x cadastro), somente leitura, com Excel.
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const XLSX = require("xlsx");
const F = require("./helpers/fabrica");
const { iniciar } = require("./helpers/servidor");

let api;
before(async () => { api = await iniciar(); });
after(async () => { await api.fechar(); await F.pool.end(); });

async function pessoa(empresaId, { nome, matricula = null, cpf = null, cliente = null }) {
  const [r] = await F.pool.query(
    "INSERT INTO pessoas (empresa_id, nome, matricula, cpf, cliente, status_identidade) VALUES (?,?,?,?,?,?)",
    [empresaId, nome, matricula, cpf, cliente, cpf ? "confirmada" : "provisoria"]
  );
  return r.insertId;
}
async function naTurma(turma, pessoaId, nome, matricula = null, cpf = null) {
  const [r] = await F.pool.query(
    "INSERT INTO treinamento_participantes (treinamento_id, nome, matricula, cpf, cliente, pessoa_id) VALUES (?,?,?,?,?,?)",
    [turma.id, nome, matricula, cpf, turma.cliente, pessoaId]
  );
  return r.insertId;
}
async function ambiente() {
  const e = await F.criarEmpresa();
  const coord = await F.criarUsuario({ empresa_id: e.id, perfil: "coordenador" });
  return { e, coord };
}
const um = async (sql, p = []) => (await F.pool.query(sql, p))[0][0];
const CPF_A = "03671373563";

test("inclusão manual: CPF de uma pessoa com outra matrícula e outro nome é recusado e o cadastro não é renomeado", async () => {
  const { e, coord } = await ambiente();
  const turma = await F.criarTurma({ empresa_id: e.id, cliente: "Safra" });
  const id = await pessoa(e.id, { nome: "Carla Souza", matricula: "500", cpf: CPF_A, cliente: "Safra" });
  const r = await api.post(`/api/treinamentos/${turma.id}/participantes`, {
    nome: "Beatriz Lima", matricula: "600", cpf: CPF_A, cliente: "Safra", turma: "T", supervisor: "S", operacao: "O", data_admissao: "2026-01-10",
  }, { token: coord.token });
  assert.equal(r.status, 409, r.texto);
  assert.equal(r.json.conflito_cpf, true);
  assert.equal(r.json.pessoa_existente.id, id);
  assert.equal((await um("SELECT nome FROM pessoas WHERE id = ?", [id])).nome, "Carla Souza", "cadastro não foi renomeado");
  assert.equal((await um("SELECT COUNT(*) n FROM treinamento_participantes WHERE treinamento_id = ?", [turma.id])).n, 0);
});

test("inclusão manual: mesma pessoa com nome parecido ou mesma matrícula continua entrando", async () => {
  const { e, coord } = await ambiente();
  const turma = await F.criarTurma({ empresa_id: e.id, cliente: "Safra" });
  await pessoa(e.id, { nome: "Carla Souza", matricula: "500", cpf: CPF_A, cliente: "Safra" });
  const base = { cliente: "Safra", turma: "T", supervisor: "S", operacao: "O", data_admissao: "2026-01-10" };
  const ok1 = await api.post(`/api/treinamentos/${turma.id}/participantes`, { ...base, nome: "Carla Souza", matricula: "500", cpf: CPF_A }, { token: coord.token });
  assert.ok([200, 201].includes(ok1.status), ok1.texto);
  const turma2 = await F.criarTurma({ empresa_id: e.id, cliente: "Safra" });
  const ok2 = await api.post(`/api/treinamentos/${turma2.id}/participantes`, { ...base, nome: "Carla Maria Souza", matricula: "999", cpf: CPF_A }, { token: coord.token });
  assert.ok([200, 201].includes(ok2.status), ok2.texto + " (nome parecido com matrícula nova: mesma pessoa)");
});

const planilhaP = (linhas) => {
  const ws = XLSX.utils.json_to_sheet(linhas);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "P");
  return XLSX.write(wb, { type: "buffer", bookType: "xlsx" });
};
const linhaP = (o) => ({ nome: "", matricula: "", cpf: "", cliente: "Safra", turma: "T", supervisor: "S", operacao: "O", data_admissao: "2026-01-10", ...o });

test("importação: conferir mostra conflito tipo cpf (sem vincular) e importar pula a linha sem renomear ninguém", async () => {
  const { e, coord } = await ambiente();
  const turma = await F.criarTurma({ empresa_id: e.id, cliente: "Safra" });
  const id = await pessoa(e.id, { nome: "Carla Souza", matricula: "500", cpf: CPF_A, cliente: "Safra" });
  const buf = planilhaP([
    linhaP({ nome: "Beatriz Lima", matricula: "600", cpf: CPF_A }),
    linhaP({ nome: "Diego Reis", matricula: "700" }),
  ]);
  const sim = await api.enviarArquivo("/api/treinamentos/importar-participantes", buf, { token: coord.token, campos: { treinamento_id: String(turma.id), simular: "1" } });
  assert.equal(sim.status, 200, sim.texto);
  const c = sim.json.conflitos.find((x) => x.tipo === "cpf");
  assert.ok(c, "conflito tipo cpf listado");
  assert.equal(c.pode_vincular, false);
  assert.equal(c.pessoa.id, id);

  const imp = await api.enviarArquivo("/api/treinamentos/importar-participantes", buf, { token: coord.token, campos: { treinamento_id: String(turma.id) } });
  assert.equal(imp.status, 200, imp.texto);
  assert.equal((await um("SELECT nome FROM pessoas WHERE id = ?", [id])).nome, "Carla Souza");
  const nomes = (await F.pool.query("SELECT nome FROM treinamento_participantes WHERE treinamento_id = ?", [turma.id]))[0].map((x) => x.nome);
  assert.deepEqual(nomes, ["Diego Reis"], "só a linha sem conflito entrou");
  assert.ok((imp.json.linhas_ignoradas || []).some((i) => /CPF/.test(i.motivo)));
});

test("corrigir: a matrícula nova só vai para linhas que tinham a antiga; linha com outra matrícula fica e é contada", async () => {
  const { e, coord } = await ambiente();
  const t1 = await F.criarTurma({ empresa_id: e.id, cliente: "Safra" });
  const t2 = await F.criarTurma({ empresa_id: e.id, cliente: "Safra" });
  const t3 = await F.criarTurma({ empresa_id: e.id, cliente: "Safra" });
  const id = await pessoa(e.id, { nome: "Mateus Nonato", matricula: "151303", cliente: "Safra" });
  const l1 = await naTurma(t1, id, "Mateus Nonato", "151303");
  const l2 = await naTurma(t2, id, "Mateus Nonato", "0151303"); // mesma matrícula com zero à esquerda
  const l3 = await naTurma(t3, id, "Outra Pessoa", "999999"); // ligada por engano
  const r = await api.patch(`/api/pessoas/${id}`, { matricula: "151330" }, { token: coord.token });
  assert.equal(r.status, 200, r.texto);
  assert.equal((await um("SELECT matricula FROM treinamento_participantes WHERE id = ?", [l1])).matricula, "151330");
  assert.equal((await um("SELECT matricula FROM treinamento_participantes WHERE id = ?", [l2])).matricula, "151330");
  assert.equal((await um("SELECT matricula FROM treinamento_participantes WHERE id = ?", [l3])).matricula, "999999", "linha de outra matrícula preservada");
  assert.equal(r.json.linhas_de_turma_atualizadas, 2);
  assert.equal(r.json.linhas_de_turma_com_outra_matricula, 1);
});

test("divergências: lista matrícula diferente e nomes diferentes; só coordenação/assistente; Excel; isolado por ambiente", async () => {
  const { e, coord } = await ambiente();
  const assist = await F.criarUsuario({ empresa_id: e.id, perfil: "assistente_treinamento" });
  const instr = await F.criarUsuario({ empresa_id: e.id, perfil: "instrutor" });
  const t1 = await F.criarTurma({ empresa_id: e.id, cliente: "Safra" });
  const t2 = await F.criarTurma({ empresa_id: e.id, cliente: "Safra" });
  const id = await pessoa(e.id, { nome: "Ana Lima", matricula: "100", cliente: "Safra" });
  await naTurma(t1, id, "Ana Lima", "100");
  await naTurma(t2, id, "Joana Prado", "200");
  const certa = await pessoa(e.id, { nome: "Paulo Dias", matricula: "300", cliente: "Safra" });
  await naTurma(t1, certa, "paulo dias", "0300"); // só caixa/zero: não é divergência

  const outra = await ambiente();
  const tOutra = await F.criarTurma({ empresa_id: outra.e.id, cliente: "X" });
  const pOutra = await pessoa(outra.e.id, { nome: "Zé", matricula: "1", cliente: "X" });
  await naTurma(tOutra, pOutra, "Zé", "2");

  assert.equal((await api.get("/api/pessoas/divergencias", { token: instr.token })).status, 403);
  const r = await api.get("/api/pessoas/divergencias", { token: assist.token });
  assert.equal(r.status, 200, r.texto);
  assert.equal(r.json.resumo.linhas_matricula_diferente, 1);
  assert.equal(r.json.matricula_diferente[0].pessoa_id, id);
  assert.equal(r.json.resumo.pessoas_nomes_diferentes, 1);
  assert.equal(r.json.nomes_diferentes[0].pessoa_id, id);

  const x = await api.baixar("/api/pessoas/divergencias?formato=xlsx", { token: coord.token });
  assert.equal(x.status, 200);
  const wb = XLSX.read(x.buffer, { type: "buffer" });
  assert.deepEqual(wb.SheetNames, ["Matrícula da turma x cadastro", "Pessoa com nomes diferentes"]);
});
