// 30/12/2026: o analista de conteúdo cria e edita turma; a assistente de treinamento edita, mas não cria (decisão 12).
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const F = require("./helpers/fabrica");
const { iniciar } = require("./helpers/servidor");

let api;
before(async () => { api = await iniciar(); });
after(async () => { await api.fechar(); await F.pool.end(); });

const corpo = (extra = {}) => ({
  tema: F.unico("Turma do analista"), cliente: "Safra", instrutor: "Instrutor Teste", carga_horaria: 8,
  data_inicio: "2027-02-01", data_fim: "2027-02-03", modalidade: "online", ...extra,
});

test("analista de conteúdo cria turma no próprio ambiente e consegue editá-la; assistente e treinando não criam", async () => {
  const e = await F.criarEmpresa();
  const outra = await F.criarEmpresa();
  const analista = await F.criarUsuario({ empresa_id: e.id, perfil: "analista_conteudo" });
  const assist = await F.criarUsuario({ empresa_id: e.id, perfil: "assistente_treinamento" });
  const trein = await F.criarUsuario({ empresa_id: e.id, perfil: "treinando" });

  const c = await api.post("/api/treinamentos", corpo(), { token: analista.token });
  assert.ok([200, 201].includes(c.status), c.texto);
  const id = c.json.id || c.json.data?.id;
  assert.ok(id, c.texto);
  const [[t]] = await F.pool.query("SELECT empresa_id, tema FROM treinamentos WHERE id = ?", [id]);
  assert.equal(t.empresa_id, e.id, "a turma nasce no ambiente do analista");
  assert.notEqual(t.empresa_id, outra.id);

  const ed = await api.put(`/api/treinamentos/${id}`, corpo({ tema: "Tema ajustado" }), { token: analista.token });
  assert.equal(ed.status, 200, ed.texto);

  assert.equal((await api.post("/api/treinamentos", corpo(), { token: assist.token })).status, 403);
  assert.equal((await api.post("/api/treinamentos", corpo(), { token: trein.token })).status, 403);
});

test("analista de conteúdo pode ser o responsável (instrutor) e instrutor adicional da turma", async () => {
  const e = await F.criarEmpresa();
  const coord = await F.criarUsuario({ empresa_id: e.id, perfil: "coordenador" });
  const analista = await F.criarUsuario({ empresa_id: e.id, perfil: "analista_conteudo", nome: "Marina Analista" });
  const instr = await F.criarUsuario({ empresa_id: e.id, perfil: "instrutor", nome: "Paulo Instrutor" });

  const c = await api.post("/api/treinamentos", corpo({ instrutor: analista.nome }), { token: analista.token });
  assert.ok([200, 201].includes(c.status), c.texto);
  const id = c.json.id || c.json.data?.id;
  const [[t]] = await F.pool.query("SELECT instrutor FROM treinamentos WHERE id = ?", [id]);
  assert.equal(t.instrutor, "Marina Analista");

  // analista como instrutor ADICIONAL de uma turma conduzida por instrutor
  const c2 = await api.post("/api/treinamentos", corpo({ instrutor: instr.nome }), { token: coord.token });
  const id2 = c2.json.id || c2.json.data?.id;
  const ad = await api.put(`/api/treinamentos/${id2}/instrutores`, { instrutores: [analista.nome] }, { token: coord.token });
  assert.equal(ad.status, 200, ad.texto);
  const inv = await api.put(`/api/treinamentos/${id2}/instrutores`, { instrutores: ["Fulano Inexistente"] }, { token: coord.token });
  assert.equal(inv.status, 400);
});
