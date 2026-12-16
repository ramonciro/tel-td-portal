// R&S — "Turma em treinamento" digitada pelo R&S na RP (16/12/2026).
// Nem todos os sites usam o portal: HCS 1º dia Av. Técnica, HCS em sala, situação e observação da turma são DIGITADOS
// no formulário da RP (nada vem de outros módulos). Vazio = null ("—" na tela), diferente de 0.
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const ExcelJS = require("exceljs");
const F = require("./helpers/fabrica");
const { iniciar } = require("./helpers/servidor");

let api, emp, coord, gestor;

const corpoBase = (extra = {}) => ({
  mes_referencia: "2026-12", site: "Site Teste", setor: "OPERACIONAL", produto: F.unico("Produto"), status: "EM ANDAMENTO",
  data_recebimento: "2026-12-01", hcs: 20, hcs_com_to: 24, hcs_aprovados: 22, qtd_entregue: 0, ...extra,
});
const lerRP = async (id, usuario = coord) => {
  const lista = await api.get("/api/rs/rps?mes=2026-12&limit=500", { token: usuario.token });
  assert.equal(lista.status, 200);
  return lista.json.rps.find((r) => r.id === id);
};

before(async () => {
  api = await iniciar();
  emp = await F.criarEmpresa();
  await F.pool.query("INSERT INTO rs_sites (empresa_id, nome, ativo) VALUES (?, 'Site Teste', 1)", [emp.id]);
  coord = await F.criarUsuario({ empresa_id: emp.id, perfil: "coordenador_rs" });
  gestor = await F.criarUsuario({ empresa_id: emp.id, perfil: "gestor_rs" });
});
after(async () => { await api.fechar(); await F.pool.end(); });

test("o R&S digita 1º dia, em sala, situação e observação; a lista devolve e o gestor também lê", async () => {
  const c = await api.post("/api/rs/rps", corpoBase({ hcs_1o_dia: 21, hcs_em_sala: 19, turma_status: "Em treinamento", turma_obs: "Turma 2 começou na segunda" }), { token: coord.token });
  assert.equal(c.status, 201, c.texto);
  const rp = await lerRP(c.json.id);
  assert.equal(rp.hcs_1o_dia, 21);
  assert.equal(rp.hcs_em_sala, 19);
  assert.equal(rp.turma_status, "Em treinamento");
  assert.equal(rp.turma_obs, "Turma 2 começou na segunda");
  assert.equal(rp.numeros_incoerentes, "");
  const g = await lerRP(c.json.id, gestor);
  assert.equal(g.hcs_em_sala, 19);
  const det = await api.get(`/api/rs/rps/${c.json.id}`, { token: gestor.token });
  assert.equal(det.json.hcs_1o_dia, 21);
});

test("não preenchido fica null (não 0) e os totais somam só o que foi digitado", async () => {
  const vazio = await api.post("/api/rs/rps", corpoBase(), { token: coord.token });
  assert.equal(vazio.status, 201, vazio.texto);
  const rp = await lerRP(vazio.json.id);
  assert.equal(rp.hcs_1o_dia, null);
  assert.equal(rp.hcs_em_sala, null);
  assert.equal(rp.turma_status, null);
  const lista = await api.get("/api/rs/rps?mes=2026-12&limit=500", { token: coord.token });
  const soma = lista.json.rps.reduce((s, r) => s + (r.status === "CANCELADA" ? 0 : Number(r.hcs_em_sala) || 0), 0);
  assert.equal(Number(lista.json.totais.hcs_em_sala), soma);
  assert.ok(soma >= 19);
});

test("editar muda os números; editar outro campo sem mandar esses não apaga", async () => {
  const c = await api.post("/api/rs/rps", corpoBase({ hcs_1o_dia: 10, hcs_em_sala: 9 }), { token: coord.token });
  const e1 = await api.put(`/api/rs/rps/${c.json.id}`, { hcs_em_sala: 7, turma_status: "Finalizada" }, { token: coord.token });
  assert.equal(e1.status, 200, e1.texto);
  let rp = await lerRP(c.json.id);
  assert.equal(rp.hcs_1o_dia, 10);
  assert.equal(rp.hcs_em_sala, 7);
  assert.equal(rp.turma_status, "Finalizada");
  const e2 = await api.put(`/api/rs/rps/${c.json.id}`, { observacoes: "só uma anotação" }, { token: coord.token });
  assert.equal(e2.status, 200, e2.texto);
  rp = await lerRP(c.json.id);
  assert.equal(rp.hcs_em_sala, 7);
  assert.equal(rp.turma_status, "Finalizada");
  const e3 = await api.put(`/api/rs/rps/${c.json.id}`, { hcs_em_sala: "" }, { token: coord.token }); // limpar volta para "não preenchido"
  assert.equal(e3.status, 200, e3.texto);
  assert.equal((await lerRP(c.json.id)).hcs_em_sala, null);
});

test("passar dos enviados só AVISA (⚠ na lista), não bloqueia", async () => {
  const c = await api.post("/api/rs/rps", corpoBase({ hcs_aprovados: 5, hcs: 5, hcs_com_to: 5, hcs_1o_dia: 8, hcs_em_sala: 6 }), { token: coord.token });
  assert.equal(c.status, 201, c.texto);
  const rp = await lerRP(c.json.id);
  assert.match(rp.numeros_incoerentes, /HCS 1º dia \(8\) maior que os enviados/);
  assert.match(rp.numeros_incoerentes, /HCS em sala \(6\) maior que os enviados/);
});

test("valores inválidos são recusados; gestor_rs não grava", async () => {
  const neg = await api.post("/api/rs/rps", corpoBase({ hcs_em_sala: -2 }), { token: coord.token });
  assert.equal(neg.status, 400);
  const st = await api.post("/api/rs/rps", corpoBase({ turma_status: "Sei lá" }), { token: coord.token });
  assert.equal(st.status, 400);
  assert.match(st.json.message, /turma_status/);
  const g = await api.post("/api/rs/rps", corpoBase({ hcs_em_sala: 3 }), { token: gestor.token });
  assert.equal(g.status, 403);
});

test("RP estratégica não guarda a turma em treinamento", async () => {
  const c = await api.post("/api/rs/rps", corpoBase({ setor: "ESTRATÉGICO", cargo: "Gerente", hcs_1o_dia: 4, hcs_em_sala: 4, turma_status: "Em treinamento" }), { token: coord.token });
  assert.equal(c.status, 201, c.texto);
  const rp = await lerRP(c.json.id);
  assert.equal(rp.hcs_1o_dia, null);
  assert.equal(rp.hcs_em_sala, null);
  assert.equal(rp.turma_status, null);
});

test("a planilha da lista sai com o nome novo e as colunas da turma", async () => {
  const r = await api.baixar("/api/rs/rps-exportar?mes=2026-12", { token: coord.token });
  assert.equal(r.status, 200);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(r.buffer);
  const cab = wb.getWorksheet("RPs").getRow(1).values.map((v) => String(v || ""));
  for (const t of ["HC'S enviados para início Av. Técnica", "HCS 1º dia Av. Técnica", "HCS em sala", "Situação da turma", "Obs. da turma"]) {
    assert.ok(cab.includes(t), `faltou a coluna ${t}`);
  }
  assert.ok(!cab.includes("HC'S aprovados"));
});

test("a migração 0002 é idempotente (rodar de novo não quebra)", async () => {
  const mig = require("../src/database/migracoes/0002_rps_turma_em_treinamento");
  await mig.up({ pool: F.pool });
  await mig.up({ pool: F.pool });
});
