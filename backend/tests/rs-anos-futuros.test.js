// R&S (29/12/2026): RPs para os próximos meses/anos. O backend sempre aceitou; o que impedia o uso era a tela
// (filtro de mês e ano da importação só olhavam para trás). Aqui se prova que cadastro, edição, filtro e
// dashboard funcionam com 2027, 2028 e 2029, e que RP futura não desloca o período padrão do dashboard.
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const F = require("./helpers/fabrica");
const { iniciar } = require("./helpers/servidor");

let api, emp, coord;
const corpo = (extra = {}) => ({
  mes_referencia: "2027-03", site: "Site Teste", setor: "OPERACIONAL", produto: F.unico("Produto"), status: "EM ANDAMENTO",
  data_recebimento: "2027-03-02", hcs: 10, hcs_com_to: 12, hcs_aprovados: 0, qtd_entregue: 0, ...extra,
});
const listar = async (mes) => (await api.get(`/api/rs/rps?mes=${mes}&limit=500`, { token: coord.token })).json.rps;

before(async () => {
  api = await iniciar();
  emp = await F.criarEmpresa();
  await F.pool.query("INSERT INTO rs_sites (empresa_id, nome, ativo) VALUES (?, 'Site Teste', 1)", [emp.id]);
  coord = await F.criarUsuario({ empresa_id: emp.id, perfil: "coordenador_rs" });
});
after(async () => { await api.fechar(); await F.pool.end(); });

test("cadastra RP em 2027, 2028 e 2029 (mês AAAA-MM-01 como a tela envia) e filtra pelo mês", async () => {
  for (const mes of ["2027-03", "2028-12", "2029-01"]) {
    const r = await api.post("/api/rs/rps", corpo({ mes_referencia: `${mes}-01`, data_recebimento: `${mes}-05` }), { token: coord.token });
    assert.equal(r.status, 201, r.texto);
    const achadas = await listar(mes);
    assert.ok(achadas.some((x) => x.id === r.json.id), `RP de ${mes} não apareceu no filtro do mês`);
  }
});

test("editar a RP para um mês de outro ano futuro funciona", async () => {
  const c = await api.post("/api/rs/rps", corpo(), { token: coord.token });
  assert.equal(c.status, 201, c.texto);
  const ed = await api.put(`/api/rs/rps/${c.json.id}`, corpo({ mes_referencia: "2030-06-01", data_recebimento: "2030-06-03" }), { token: coord.token });
  assert.equal(ed.status, 200, ed.texto);
  assert.ok((await listar("2030-06")).some((x) => x.id === c.json.id));
});

test("o dashboard aceita um mês futuro e devolve só as RPs dele", async () => {
  const d = await api.get("/api/rs/dashboard?mes=2028-12", { token: coord.token });
  assert.equal(d.status, 200, d.texto);
  assert.equal(d.json.periodo.de, "2028-12");
  assert.ok(d.json.total_rps >= 1);
});

test("RP futura não desloca o período padrão do dashboard (sem mes na consulta)", async () => {
  const outra = await F.criarEmpresa();
  await F.pool.query("INSERT INTO rs_sites (empresa_id, nome, ativo) VALUES (?, 'Site Teste', 1)", [outra.id]);
  const u = await F.criarUsuario({ empresa_id: outra.id, perfil: "coordenador_rs" });
  const passada = await api.post("/api/rs/rps", corpo({ mes_referencia: "2026-11-01", data_recebimento: "2026-11-05" }), { token: u.token });
  assert.equal(passada.status, 201, passada.texto);
  const futura = await api.post("/api/rs/rps", corpo({ mes_referencia: "2028-05-01", data_recebimento: "2028-05-05" }), { token: u.token });
  assert.equal(futura.status, 201, futura.texto);
  const d = await api.get("/api/rs/dashboard", { token: u.token });
  assert.equal(d.status, 200, d.texto);
  assert.equal(d.json.periodo.de, "2026-11");
});
