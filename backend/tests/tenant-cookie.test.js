/**
 * O ambiente (req.empresaId) tem de ser o mesmo para quem entra com o cabeçalho Authorization e para quem entra
 * pelo cookie td_sessao. Regressão de 07/12/2026: com cookie o ambiente ficava vazio (null), o RH/Núcleo
 * respondiam "Você não tem acesso ao módulo..." e nas telas com filtro opcional o filtro por empresa sumia.
 * Sem banco: a consulta da empresa é simulada.
 */
process.env.JWT_SECRET = "segredo-de-teste-tenant-cookie";
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const jwt = require("jsonwebtoken");

// Troca o pool por um falso ANTES de carregar o middleware (cada arquivo de teste roda em processo próprio).
const dbPath = require.resolve(path.join(__dirname, "../src/lib/db"));
require.cache[dbPath] = {
  id: dbPath, filename: dbPath, loaded: true,
  exports: { query: async (_sql, [id]) => [[{ id, nome: `Empresa ${id}`, ativo: 1 }]] },
};
const { clientMiddleware } = require("../src/middlewares/clientMiddleware");
const { NOME_COOKIE } = require("../src/lib/sessaoCookie");

const assina = (payload) => jwt.sign(payload, process.env.JWT_SECRET, { expiresIn: 60 });
async function rodar(headers) {
  const req = { headers };
  await new Promise((ok) => clientMiddleware(req, { status: () => ({ json: ok }) }, ok));
  return req.empresaId;
}

test("cabeçalho Authorization define o ambiente", async () => {
  const t = assina({ id: 1, perfil: "coordenador", empresa_id: 7 });
  assert.equal(await rodar({ authorization: `Bearer ${t}` }), 7);
});

test("cookie td_sessao define o MESMO ambiente (regressão 07/12/2026)", async () => {
  const t = assina({ id: 1, perfil: "coordenador_rh", empresa_id: 7 });
  assert.equal(await rodar({ cookie: `${NOME_COOKIE}=${encodeURIComponent(t)}` }), 7);
  assert.equal(await rodar({ cookie: `outro=1; ${NOME_COOKIE}=${t}; mais=2` }), 7);
});

test("cabeçalho tem prioridade sobre o cookie (mesma ordem do authRequired)", async () => {
  const a = assina({ id: 1, perfil: "coordenador", empresa_id: 3 });
  const b = assina({ id: 2, perfil: "coordenador", empresa_id: 9 });
  assert.equal(await rodar({ authorization: `Bearer ${a}`, cookie: `${NOME_COOKIE}=${b}` }), 3);
});

test("super_admin por cookie continua com visão global (null)", async () => {
  const t = assina({ id: 1, perfil: "super_admin", empresa_id: null });
  assert.equal(await rodar({ cookie: `${NOME_COOKIE}=${t}` }), null);
});

test("cookie sem empresa no token (não super_admin) fecha o acesso (-1), não abre", async () => {
  const t = assina({ id: 1, perfil: "coordenador", empresa_id: null });
  assert.equal(await rodar({ cookie: `${NOME_COOKIE}=${t}` }), -1);
});

test("cookie inválido ou ausente não define ambiente (o authRequired responde 401)", async () => {
  assert.equal(await rodar({ cookie: `${NOME_COOKIE}=lixo` }), null);
  assert.equal(await rodar({}), null);
});
