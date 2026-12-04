/**
 * sessao-cookie.test.js — O5 etapa 1: sessão em cookie httpOnly (04/12/2026).
 * A API aceita o cookie além do cabeçalho Authorization; o login só grava o cookie quando pedido;
 * método que altera dados com cookie exige origem permitida (CSRF).
 */
require("./helpers/ambiente");
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const bcrypt = require("bcryptjs");
const { iniciar } = require("./helpers/servidor");
const { pool, criarEmpresa, criarUsuario, unico } = require("./helpers/fabrica");
const sessaoCookie = require("../src/lib/sessaoCookie");

let api;
let empresa;
let pessoa; // usuário com senha real, para logar
const SENHA = "Senha#Forte2026";
const ORIGEM_OK = "https://tel-td-portal.vercel.app";

async function chamar(metodo, caminho, { cookie, token, origin, corpo } = {}) {
  const headers = {};
  if (cookie) headers.Cookie = cookie;
  if (token) headers.Authorization = `Bearer ${token}`;
  if (origin) headers.Origin = origin;
  if (corpo !== undefined) headers["Content-Type"] = "application/json";
  const res = await fetch(api.base + caminho, { method: metodo, headers, body: corpo !== undefined ? JSON.stringify(corpo) : undefined });
  const texto = await res.text();
  let json = null;
  try { json = JSON.parse(texto); } catch (_) { /* não-JSON */ }
  return { status: res.status, json, setCookie: res.headers.getSetCookie ? res.headers.getSetCookie() : [] };
}

before(async () => {
  api = await iniciar();
  empresa = await criarEmpresa();
  pessoa = await criarUsuario({ empresa_id: empresa.id, perfil: "coordenador" });
  const hash = await bcrypt.hash(SENHA, 4);
  await pool.query("UPDATE usuarios SET senha = ? WHERE id = ?", [hash, pessoa.id]);
});

after(async () => { await api.fechar(); await pool.end(); });

test("login SEM usar_cookie: não grava cookie nenhum (comportamento de hoje)", async () => {
  const r = await chamar("POST", "/api/auth/login", { corpo: { email: pessoa.email, senha: SENHA } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.ok(r.json.token);
  assert.equal(r.setCookie.length, 0);
});

test("login COM usar_cookie: grava td_sessao httpOnly, SameSite=Lax, Path=/ e NÃO devolve o token no corpo", async () => {
  const r = await chamar("POST", "/api/auth/login", { corpo: { email: pessoa.email, senha: SENHA, usar_cookie: true } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.token, undefined, "com cookie, o token não aparece na resposta");
  assert.ok(r.json.user && r.json.user.email, "o objeto user continua vindo");
  const c = r.setCookie.find((x) => x.startsWith("td_sessao="));
  assert.ok(c, "faltou o Set-Cookie td_sessao");
  assert.match(c, /HttpOnly/i);
  assert.match(c, /SameSite=Lax/i);
  assert.match(c, /Path=\//);
  assert.match(c, /Max-Age=43200/);
  assert.doesNotMatch(c, /;\s*Secure/i, "em teste (NODE_ENV=test) não é Secure; em produção é");
});

test("o cookie gravado pelo login serve de verdade: login -> Set-Cookie -> chamada autenticada só com o cookie", async () => {
  const login = await chamar("POST", "/api/auth/login", { corpo: { email: pessoa.email, senha: SENHA, usar_cookie: true } });
  const linha = login.setCookie.find((x) => x.startsWith("td_sessao="));
  const cookie = linha.split(";")[0]; // o navegador devolve só nome=valor
  const r = await chamar("GET", "/api/avisos", { cookie });
  assert.equal(r.status, 200, JSON.stringify(r.json));
});

test("o cookie sozinho autentica uma leitura (GET)", async () => {
  const r = await chamar("GET", "/api/avisos", { cookie: `td_sessao=${encodeURIComponent(pessoa.token)}` });
  assert.equal(r.status, 200, JSON.stringify(r.json));
});

test("o cabeçalho Authorization continua funcionando e tem prioridade sobre o cookie", async () => {
  const sozinho = await chamar("GET", "/api/avisos", { token: pessoa.token });
  assert.equal(sozinho.status, 200);
  const comCookieRuim = await chamar("GET", "/api/avisos", { token: pessoa.token, cookie: "td_sessao=lixo" });
  assert.equal(comCookieRuim.status, 200, "Bearer válido não pode ser derrubado por cookie inválido");
});

test("cookie inválido ou sem token: 401", async () => {
  const lixo = await chamar("GET", "/api/avisos", { cookie: "td_sessao=isto.nao.e.jwt" });
  assert.equal(lixo.status, 401);
  const nada = await chamar("GET", "/api/avisos", {});
  assert.equal(nada.status, 401);
  assert.equal(nada.json.codigo, "TOKEN_AUSENTE");
});

test("CSRF: com cookie, método que altera dados sem Origin ou com Origin estranho é barrado (403)", async () => {
  const cookie = `td_sessao=${encodeURIComponent(pessoa.token)}`;
  const semOrigem = await chamar("POST", "/api/auth/alterar-senha", { cookie, corpo: {} });
  assert.equal(semOrigem.status, 403);
  assert.equal(semOrigem.json.codigo, "ORIGEM_NAO_PERMITIDA");
  const hostil = await chamar("POST", "/api/auth/alterar-senha", { cookie, origin: "https://site-malicioso.example", corpo: {} });
  assert.equal(hostil.status, 403);
  assert.equal(hostil.json.codigo, "ORIGEM_NAO_PERMITIDA");
});

test("CSRF: com cookie e Origin do portal, a requisição passa pela checagem de origem", async () => {
  const cookie = `td_sessao=${encodeURIComponent(pessoa.token)}`;
  const r = await chamar("POST", "/api/auth/alterar-senha", { cookie, origin: ORIGEM_OK, corpo: {} });
  assert.notEqual(r.json && r.json.codigo, "ORIGEM_NAO_PERMITIDA");
  assert.notEqual(r.status, 401, "o token do cookie foi aceito");
});

test("CSRF só vale para cookie: com Authorization, método que altera dados não exige Origin", async () => {
  const r = await chamar("POST", "/api/auth/alterar-senha", { token: pessoa.token, corpo: {} });
  assert.notEqual(r.json && r.json.codigo, "ORIGEM_NAO_PERMITIDA");
});

test("sair: apaga o cookie (Max-Age=0 / expirado) sem exigir login", async () => {
  const r = await chamar("POST", "/api/auth/sair", { corpo: {} });
  assert.equal(r.status, 200);
  const c = r.setCookie.find((x) => x.startsWith("td_sessao="));
  assert.ok(c, "faltou o Set-Cookie que apaga o cookie");
  assert.match(c, /(Max-Age=0|Expires=Thu, 01 Jan 1970)/i);
  assert.match(c, /HttpOnly/i);
});

test("lerCookie: acha o cookie certo no meio de outros e ignora lixo", () => {
  assert.equal(sessaoCookie.lerCookie({ headers: { cookie: "a=1; td_sessao=abc%20def; b=2" } }), "abc def");
  assert.equal(sessaoCookie.lerCookie({ headers: { cookie: "outro=1" } }), "");
  assert.equal(sessaoCookie.lerCookie({ headers: {} }), "");
  assert.equal(sessaoCookie.lerCookie({ headers: { cookie: "td_sessao=%E0%A4%A" } }), "", "valor malformado não derruba");
  assert.equal(sessaoCookie.lerCookie({ headers: { cookie: "td_sessao_x=1" } }), "");
});

test("em produção o cookie é Secure; fora dela não", () => {
  assert.equal(sessaoCookie.opcoes({ NODE_ENV: "production" }).secure, true);
  assert.equal(sessaoCookie.opcoes({ NODE_ENV: "test" }).secure, false);
  assert.equal(sessaoCookie.opcoes({ NODE_ENV: "production" }).httpOnly, true);
});
