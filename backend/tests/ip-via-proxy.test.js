/**
 * ip-via-proxy.test.js — O5 etapa 2: IP real do usuário pelo repasse da Vercel (04/12/2026).
 * O IP informado no cabeçalho só vale quando o segredo combinado confere.
 */
require("./helpers/ambiente");
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { iniciar } = require("./helpers/servidor");
const { pool } = require("./helpers/fabrica");

const SEGREDO = "segredo-de-teste-do-proxy";
let api;

async function ip(headers = {}) {
  const res = await fetch(api.base + "/api/health/ip", { headers });
  return { status: res.status, json: await res.json(), cache: res.headers.get("cache-control") };
}

before(async () => { api = await iniciar(); });
after(async () => { delete process.env.TD_PROXY_SEGREDO; await api.fechar(); await pool.end(); });

test("sem segredo configurado: o cabeçalho x-td-ip é ignorado", async () => {
  delete process.env.TD_PROXY_SEGREDO;
  const r = await ip({ "x-td-proxy": SEGREDO, "x-td-ip": "203.0.113.9" });
  assert.equal(r.status, 200);
  assert.equal(r.json.via_proxy_confiavel, false);
  assert.notEqual(r.json.ip, "203.0.113.9");
  assert.equal(r.json.segredo_configurado, false);
  assert.equal(r.cache, "no-store");
});

test("com segredo certo e IP válido: req.ip e X-Forwarded-For passam a ser o IP do cliente", async () => {
  process.env.TD_PROXY_SEGREDO = SEGREDO;
  const r = await ip({ "x-td-proxy": SEGREDO, "x-td-ip": "203.0.113.9" });
  assert.equal(r.json.via_proxy_confiavel, true);
  assert.equal(r.json.ip, "203.0.113.9");
  assert.equal(r.json.x_forwarded_for, "203.0.113.9");
});

test("IPv6 também vale", async () => {
  process.env.TD_PROXY_SEGREDO = SEGREDO;
  const r = await ip({ "x-td-proxy": SEGREDO, "x-td-ip": "2001:db8::1" });
  assert.equal(r.json.via_proxy_confiavel, true);
  assert.equal(r.json.ip, "2001:db8::1");
});

test("segredo errado: ignora o IP informado e não deixa forjar", async () => {
  process.env.TD_PROXY_SEGREDO = SEGREDO;
  const r = await ip({ "x-td-proxy": "outro-segredo", "x-td-ip": "203.0.113.9", "x-forwarded-for": "198.51.100.7" });
  assert.equal(r.json.via_proxy_confiavel, false);
  assert.notEqual(r.json.ip, "203.0.113.9");
  assert.equal(r.json.cabecalho_recebido, true);
});

test("sem o cabeçalho do segredo: nada muda mesmo com x-td-ip", async () => {
  process.env.TD_PROXY_SEGREDO = SEGREDO;
  const r = await ip({ "x-td-ip": "203.0.113.9" });
  assert.equal(r.json.via_proxy_confiavel, false);
  assert.notEqual(r.json.ip, "203.0.113.9");
  assert.equal(r.json.cabecalho_recebido, false);
});

test("segredo certo mas IP inválido: ignora", async () => {
  process.env.TD_PROXY_SEGREDO = SEGREDO;
  const r = await ip({ "x-td-proxy": SEGREDO, "x-td-ip": "nao-e-ip; DROP TABLE" });
  assert.equal(r.json.via_proxy_confiavel, false);
});

test("o segredo não é devolvido em lugar nenhum da resposta", async () => {
  process.env.TD_PROXY_SEGREDO = SEGREDO;
  const res = await fetch(api.base + "/api/health/ip", { headers: { "x-td-proxy": SEGREDO, "x-td-ip": "203.0.113.9" } });
  const texto = await res.text();
  assert.ok(!texto.includes(SEGREDO));
});
