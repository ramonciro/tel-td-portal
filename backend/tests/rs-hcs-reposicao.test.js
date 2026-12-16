// R&S (17/12/2026): coluna "HC'S Reposição" na lista de RPs, logo depois de "HC'S com TO". Digitada pelo R&S; vazia = 0.
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const ExcelJS = require("exceljs");
const XLSX = require("xlsx");
const F = require("./helpers/fabrica");
const { iniciar } = require("./helpers/servidor");

let api, emp, coord, gestor;
const corpo = (extra = {}) => ({
  mes_referencia: "2026-12", site: "Site Teste", setor: "OPERACIONAL", produto: F.unico("Produto"), status: "EM ANDAMENTO",
  data_recebimento: "2026-12-01", hcs: 20, hcs_com_to: 24, hcs_aprovados: 22, qtd_entregue: 0, ...extra,
});
const lerRP = async (id, u = coord) => (await api.get("/api/rs/rps?mes=2026-12&limit=500", { token: u.token })).json.rps.find((r) => r.id === id);

before(async () => {
  api = await iniciar();
  emp = await F.criarEmpresa();
  await F.pool.query("INSERT INTO rs_sites (empresa_id, nome, ativo) VALUES (?, 'Site Teste', 1)", [emp.id]);
  coord = await F.criarUsuario({ empresa_id: emp.id, perfil: "coordenador_rs" });
  gestor = await F.criarUsuario({ empresa_id: emp.id, perfil: "gestor_rs" });
});
after(async () => { await api.fechar(); await F.pool.end(); });

test("o R&S digita HC'S Reposição (operacional e estratégica); a lista devolve e o gestor lê", async () => {
  const op = await api.post("/api/rs/rps", corpo({ hcs_reposicao: 3 }), { token: coord.token });
  assert.equal(op.status, 201, op.texto);
  const es = await api.post("/api/rs/rps", corpo({ setor: "ESTRATÉGICO", cargo: "Analista", hcs_reposicao: 2, hcs_aprovados: 20, data_fechamento_vaga: "2026-12-20" }), { token: coord.token });
  assert.equal(es.status, 201, es.texto);
  assert.equal((await lerRP(op.json.id)).hcs_reposicao, 3);
  assert.equal((await lerRP(es.json.id, gestor)).hcs_reposicao, 2);
});

test("sem preencher vale 0; valor inválido é recusado; editar sem mandar o campo não apaga", async () => {
  const c = await api.post("/api/rs/rps", corpo(), { token: coord.token });
  assert.equal(c.status, 201, c.texto);
  assert.equal((await lerRP(c.json.id)).hcs_reposicao, 0);
  const ruim = await api.post("/api/rs/rps", corpo({ hcs_reposicao: -1 }), { token: coord.token });
  assert.equal(ruim.status, 400);
  const d = await api.post("/api/rs/rps", corpo({ hcs_reposicao: 4 }), { token: coord.token });
  const ed = await api.put(`/api/rs/rps/${d.json.id}`, { observacoes: "só a observação" }, { token: coord.token });
  assert.equal(ed.status, 200, ed.texto);
  assert.equal((await lerRP(d.json.id)).hcs_reposicao, 4);
  const ed2 = await api.put(`/api/rs/rps/${d.json.id}`, { hcs_reposicao: 6 }, { token: coord.token });
  assert.equal(ed2.status, 200, ed2.texto);
  assert.equal((await lerRP(d.json.id)).hcs_reposicao, 6);
});

test("o total do rodapé soma a reposição (sem as canceladas) e não mexe nas regras dos outros números", async () => {
  const a = await api.post("/api/rs/rps", corpo({ hcs_reposicao: 5 }), { token: coord.token });
  const canc = await api.post("/api/rs/rps", corpo({ hcs_reposicao: 100, status: "CANCELADA", hcs_aprovados: 0 }), { token: coord.token });
  assert.equal(a.status, 201, a.texto);
  assert.equal(canc.status, 201, canc.texto);
  const lista = (await api.get("/api/rs/rps?mes=2026-12&limit=500", { token: coord.token })).json;
  const soma = lista.rps.reduce((s, r) => s + (r.status === "CANCELADA" ? 0 : Number(r.hcs_reposicao) || 0), 0);
  assert.equal(Number(lista.totais.hcs_reposicao), soma);
  assert.ok(soma >= 5 && soma < 100);
  assert.equal((await lerRP(a.json.id)).numeros_incoerentes, "");
});

test("o Excel da lista traz 'HC'S Reposição' logo depois de 'HC'S com TO'", async () => {
  const r = await api.baixar("/api/rs/rps-exportar?mes=2026-12", { token: coord.token });
  assert.equal(r.status, 200);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(r.buffer);
  const cab = [];
  wb.getWorksheet("RPs").getRow(1).eachCell((c) => cab.push(String(c.value)));
  const i = cab.indexOf("HC'S com TO");
  assert.ok(i >= 0, `cabeçalhos: ${cab.join(" | ")}`);
  assert.equal(cab[i + 1], "HC'S Reposição");
});

test("a importação de planilha lê a coluna 'HC'S Reposição'", async () => {
  const produto = F.unico("ProdImp");
  const aoa = [["MÊS", "SITE", "PRODUTO", "STATUS", "DATA RECEBIMENTO", "HC'S", "HC'S COM TO", "HC'S Reposição", "QTD ENTREGUE"],
               ["DEZ", "Site Teste", produto, "EM ANDAMENTO", "2026-12-02", 10, 12, 4, 0]];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), "OPERACIONAL");
  const r = await api.enviarArquivo("/api/rs/importar?ano=2026", XLSX.write(wb, { type: "buffer", bookType: "xlsx" }), { token: coord.token });
  assert.equal(r.status, 200, r.texto);
  const [[rp]] = await F.pool.query("SELECT hcs_reposicao FROM rps WHERE empresa_id = ? AND produto = ?", [emp.id, produto]);
  assert.ok(rp, r.texto.slice(0, 300));
  assert.equal(rp.hcs_reposicao, 4);
});
