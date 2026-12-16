// R&S (16/12/2026): "Aprovados" virou "Enviados para início Av. Técnica" também nas planilhas do Dashboard/Relatório,
// e a importação de planilha aceita o cabeçalho novo (planilha exportada da lista de RPs) além dos antigos.
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const ExcelJS = require("exceljs");
const XLSX = require("xlsx");
const F = require("./helpers/fabrica");
const { iniciar } = require("./helpers/servidor");

let api, emp, coord;
before(async () => {
  api = await iniciar();
  emp = await F.criarEmpresa();
  await F.pool.query("INSERT INTO rs_sites (empresa_id, nome, ativo) VALUES (?, 'Site Teste', 1)", [emp.id]);
  coord = await F.criarUsuario({ empresa_id: emp.id, perfil: "coordenador_rs" });
  await api.post("/api/rs/rps", {
    mes_referencia: "2026-12", site: "Site Teste", setor: "OPERACIONAL", produto: F.unico("Prod"), status: "EM ANDAMENTO",
    data_recebimento: "2026-12-01", hcs: 10, hcs_com_to: 12, hcs_aprovados: 9,
  }, { token: coord.token });
});
after(async () => { await api.fechar(); await F.pool.end(); });

async function textosDaPlanilha(buffer) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer);
  const textos = [];
  wb.eachSheet((ws) => ws.eachRow((row) => row.eachCell((c) => { if (typeof c.value === "string") textos.push(c.value); })));
  return textos;
}

test("a planilha do relatório/dashboard não usa mais 'Aprovados' e traz 'Enviados Av. Téc.'", async () => {
  const r = await api.baixar("/api/rs/exportar?mes=2026-12", { token: coord.token });
  assert.equal(r.status, 200);
  const t = (await textosDaPlanilha(r.buffer)).map((x) => x.toUpperCase());
  assert.ok(t.some((x) => x.includes("ENVIADOS AV. TÉC") || x.includes("ENVIADOS P/ AV. TÉCNICA")), "faltou o rótulo novo");
  assert.ok(!t.some((x) => /^(HC'S )?APROVADOS$/.test(x.trim())), "ainda existe cabeçalho 'Aprovados'");
  assert.ok(!t.some((x) => x.includes("TAXA APROVA")), "ainda existe 'Taxa aprovação'");
});

function planilha(cabecalho) {
  const aoa = [["MÊS", "SITE", "PRODUTO", "STATUS", "DATA RECEBIMENTO", "HC'S", cabecalho, "QTD ENTREGUE"],
               ["DEZ", "Site Teste", "Produto Importado", "EM ANDAMENTO", "2026-12-02", 10, 7, 0]];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), "OPERACIONAL");
  return XLSX.write(wb, { type: "buffer", bookType: "xlsx" });
}

test("a importação lê o cabeçalho novo e o antigo para a mesma coluna", async () => {
  for (const [cab, produto] of [["HC'S enviados para início Av. Técnica", "Produto Importado"], ["HCS APROVADOS", "Produto Importado"]]) {
    await F.pool.query("DELETE FROM rps WHERE empresa_id = ? AND produto = ?", [emp.id, produto]);
    const r = await api.enviarArquivo("/api/rs/importar?ano=2026", planilha(cab), { token: coord.token });
    assert.equal(r.status, 200, r.texto);
    const [[rp]] = await F.pool.query("SELECT hcs, hcs_aprovados FROM rps WHERE empresa_id = ? AND produto = ?", [emp.id, produto]);
    assert.ok(rp, `RP não importada (${cab}): ${r.texto.slice(0, 300)}`);
    assert.equal(rp.hcs_aprovados, 7, `cabeçalho "${cab}" não foi lido`);
  }
});
