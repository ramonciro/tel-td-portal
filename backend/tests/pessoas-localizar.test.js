// "Localizar pessoa" (02/12/2026): achar quem bloqueia a inclusão em turma, sem misturar ambientes.
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const F = require("./helpers/fabrica");
const { iniciar } = require("./helpers/servidor");

let api;
before(async () => { api = await iniciar(); });
after(async () => { await api.fechar(); await F.pool.end(); });

async function pessoa(empresaId, { nome, matricula = null, cpf = null, cliente = null }) {
  const [r] = await F.pool.query(
    "INSERT INTO pessoas (empresa_id, nome, matricula, cpf, cliente, status_identidade) VALUES (?,?,?,?,?, 'provisoria')",
    [empresaId, nome, matricula, cpf, cliente]
  );
  return r.insertId;
}

async function ambiente() {
  const e = await F.criarEmpresa();
  const coord = await F.criarUsuario({ empresa_id: e.id, perfil: "coordenador" });
  return { e, coord };
}

test("localizar: só coordenação; treinando e instrutor não entram", async () => {
  const { e, coord } = await ambiente();
  const instr = await F.criarUsuario({ empresa_id: e.id, perfil: "instrutor" });
  const trein = await F.criarUsuario({ empresa_id: e.id, perfil: "treinando" });
  assert.equal((await api.get("/api/pessoas/localizar?q=maria")).status, 401);
  assert.equal((await api.get("/api/pessoas/localizar?q=maria", { token: instr.token })).status, 403);
  assert.equal((await api.get("/api/pessoas/localizar?q=maria", { token: trein.token })).status, 403);
  assert.equal((await api.get("/api/pessoas/repetidas", { token: instr.token })).status, 403);
  assert.equal((await api.get("/api/pessoas/localizar?q=maria", { token: coord.token })).status, 200);
});

test("localizar: acha por nome sem acento, por matrícula com ou sem zeros e por CPF", async () => {
  const { e, coord } = await ambiente();
  const id = await pessoa(e.id, { nome: "Alessandra Vieira da Silva Dias", matricula: "153109", cpf: "12345678901", cliente: "Mercantil" });
  const busca = async (q) => (await api.get(`/api/pessoas/localizar?q=${encodeURIComponent(q)}`, { token: coord.token })).json.itens.map((i) => i.id);
  assert.deepEqual(await busca("alessandra vieira"), [id]);
  assert.deepEqual(await busca("ALESSANDRA"), [id]);
  assert.deepEqual(await busca("153109"), [id]);
  assert.deepEqual(await busca("0153109"), [id], "zeros à esquerda não atrapalham");
  assert.deepEqual(await busca("123.456.789-01"), [id], "CPF com pontuação");
  assert.deepEqual(await busca("999999"), []);
  assert.deepEqual(await busca("a"), [], "termo curto não busca");
});

test("localizar: mostra quem mais tem a mesma matrícula, o cliente e as turmas, mesmo sendo de outro cliente", async () => {
  const { e, coord } = await ambiente();
  const a = await pessoa(e.id, { nome: "Mateus Felipe Lima Nonato", matricula: "151303", cliente: "Mercantil" });
  const b = await pessoa(e.id, { nome: "Carla Souza", matricula: "0151303", cliente: "Safra" });
  const c = await pessoa(e.id, { nome: "Mateus Felipe Lima Nonato", matricula: "151303", cliente: "Mercantil" });
  const turma = await F.criarTurma({ empresa_id: e.id, cliente: "Safra" });
  const part = await F.criarParticipante(turma, "Carla Souza");
  await F.pool.query("UPDATE treinamento_participantes SET pessoa_id = ? WHERE id = ?", [b, part.id]);

  const r = await api.get("/api/pessoas/localizar?q=151303", { token: coord.token });
  assert.equal(r.status, 200);
  assert.deepEqual(r.json.itens.map((i) => i.id).sort((x, y) => x - y), [a, b, c]);
  const dela = r.json.itens.find((i) => i.id === b);
  assert.equal(dela.cliente, "Safra");
  assert.equal(dela.turmas, 1);
  assert.equal(dela.mesma_matricula.length, 2);
  const nonato = r.json.itens.find((i) => i.id === a);
  const outroNonato = nonato.mesma_matricula.find((o) => o.id === c);
  assert.equal(outroNonato.nome_parecido, true);
  assert.equal(nonato.mesma_matricula.find((o) => o.id === b).nome_parecido, false);
});

test("localizar: mostra a conta de acesso quando existe e o CPF para quem tem acesso a ele", async () => {
  const { e, coord } = await ambiente();
  const assist = await F.criarUsuario({ empresa_id: e.id, perfil: "assistente_treinamento" });
  const id = await pessoa(e.id, { nome: "Rui Barbosa", matricula: "777", cpf: "98765432100" });
  const u = await F.criarUsuario({ empresa_id: e.id, perfil: "treinando", nome: "Rui Barbosa" });
  await F.pool.query("UPDATE usuarios SET pessoa_id = ? WHERE id = ?", [id, u.id]);
  const r = await api.get("/api/pessoas/localizar?q=777", { token: coord.token });
  assert.equal(r.json.itens[0].conta.id, u.id);
  assert.equal(r.json.itens[0].conta.perfil, "treinando");
  assert.equal(r.json.itens[0].cpf, "98765432100", "coordenação vê o CPF");
  const r2 = await api.get("/api/pessoas/localizar?q=777", { token: assist.token });
  assert.equal(r2.json.itens[0].cpf, "98765432100", "assistente de treinamento também vê (mesma régua do perfil)");
});

test("localizar e repetidas não atravessam ambientes", async () => {
  const { e, coord } = await ambiente();
  const outro = await F.criarEmpresa();
  await pessoa(outro.id, { nome: "Pessoa Do Outro Ambiente", matricula: "4242", cpf: "11122233344" });
  await pessoa(outro.id, { nome: "Outra Pessoa Do Outro", matricula: "4242" });
  await pessoa(e.id, { nome: "Pessoa Daqui", matricula: "4242" });
  const r = await api.get("/api/pessoas/localizar?q=4242", { token: coord.token });
  assert.deepEqual(r.json.itens.map((i) => i.nome), ["Pessoa Daqui"]);
  assert.equal(r.json.itens[0].mesma_matricula.length, 0);
  assert.equal((await api.get("/api/pessoas/localizar?q=11122233344", { token: coord.token })).json.itens.length, 0);
  const rep = await api.get("/api/pessoas/repetidas", { token: coord.token });
  assert.equal(rep.json.total, 0);
});

test("repetidas: separa pessoas diferentes (bloqueiam) de provável duplicidade e ignora matrícula única", async () => {
  const { e, coord } = await ambiente();
  await pessoa(e.id, { nome: "Ana Paula Reis", matricula: "100", cliente: "Safra" });
  await pessoa(e.id, { nome: "Beatriz Lima", matricula: "0100", cliente: "Safra" });
  await pessoa(e.id, { nome: "Carlos Mota Neto", matricula: "200" });
  await pessoa(e.id, { nome: "Carlos Mota", matricula: "200" });
  await pessoa(e.id, { nome: "Única Pessoa", matricula: "300" });
  await pessoa(e.id, { nome: "Sem Matrícula", matricula: null });
  const r = await api.get("/api/pessoas/repetidas", { token: coord.token });
  assert.equal(r.status, 200);
  assert.equal(r.json.total, 2);
  assert.equal(r.json.pessoas_diferentes, 1);
  assert.equal(r.json.provavel_duplicidade, 1);
  assert.equal(r.json.grupos[0].tipo, "pessoas_diferentes", "as que bloqueiam vêm primeiro");
  assert.equal(r.json.grupos[0].matricula, "100");
  assert.equal(r.json.grupos[0].pessoas.length, 2);
  assert.equal(r.json.grupos[1].tipo, "provavel_duplicidade");
});

test("a rota /localizar não é capturada pelo /:id do perfil", async () => {
  const { coord } = await ambiente();
  const r = await api.get("/api/pessoas/localizar?q=zz", { token: coord.token });
  assert.equal(r.status, 200);
  assert.ok(Array.isArray(r.json.itens));
});
