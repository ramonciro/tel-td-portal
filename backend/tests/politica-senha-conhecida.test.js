// Padrão de senha (17/12/2026): a senha inicial antiga "Portal@2026" passa no formato (letra + número, 8+), mas todo mundo
// que já recebeu uma conta sabe qual é. Não vale como senha nova, quem ainda entra com ela é obrigado a trocar, e a tela
// de saúde mostra quantas contas estão com a troca pendente.
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const bcrypt = require("bcryptjs");
const { iniciar } = require("./helpers/servidor");
const F = require("./helpers/fabrica");
const { validarSenha, senhaDentroDoPadrao, senhaConhecida } = require("../src/lib/politicaSenha");

let api, emp, sa;
before(async () => {
  api = await iniciar();
  emp = await F.criarEmpresa();
  sa = await F.criarUsuario({ empresa_id: null, perfil: "super_admin" });
});
after(async () => { await api.fechar(); await F.pool.end(); });

async function contaComSenha(senha, { troca = 0 } = {}) {
  const u = await F.criarUsuario({ empresa_id: emp.id, perfil: "coordenador" });
  await F.pool.query("UPDATE usuarios SET senha = ?, troca_senha_obrigatoria = ? WHERE id = ?", [await bcrypt.hash(senha, 4), troca, u.id]);
  return u;
}
const entrar = (u, senha) => api.post("/api/auth/login", { email: u.email, senha });

test("a política recusa a senha inicial antiga (qualquer caixa) e continua aceitando senhas boas", () => {
  assert.ok(senhaConhecida("Portal@2026") && senhaConhecida("PORTAL@2026") && senhaConhecida(" portal@2026 "));
  assert.match(validarSenha("Portal@2026"), /conhecida/);
  assert.equal(senhaDentroDoPadrao("Portal@2026"), false);
  assert.equal(validarSenha("Senha#Forte2026"), null);
  assert.ok(validarSenha("curta1"));
  assert.ok(validarSenha("somenteletras"));
});

test("quem entra com Portal@2026 passa a ter a troca obrigatória; com senha boa, não", async () => {
  const antiga = await contaComSenha("Portal@2026");
  const r = await entrar(antiga, "Portal@2026");
  assert.equal(r.status, 200, r.texto);
  assert.equal(r.json.user.troca_senha_obrigatoria, true);
  const [[a]] = await F.pool.query("SELECT troca_senha_obrigatoria AS t FROM usuarios WHERE id = ?", [antiga.id]);
  assert.equal(Number(a.t), 1);

  const boa = await contaComSenha("Senha#Forte2026");
  const r2 = await entrar(boa, "Senha#Forte2026");
  assert.equal(r2.status, 200, r2.texto);
  assert.equal(r2.json.user.troca_senha_obrigatoria, false);
});

test("trocar a senha para Portal@2026 é recusado; para uma senha boa, funciona", async () => {
  const u = await contaComSenha("Senha#Forte2026");
  const ruim = await api.post("/api/auth/alterar-senha", { senhaAtual: "Senha#Forte2026", novaSenha: "Portal@2026" }, { token: u.token });
  assert.equal(ruim.status, 400);
  assert.match(ruim.json.message, /conhecida/);
  const boa = await api.post("/api/auth/alterar-senha", { senhaAtual: "Senha#Forte2026", novaSenha: "Outra#Senha2027" }, { token: u.token });
  assert.equal(boa.status, 200, boa.texto);
});

test("/admin/saude conta as contas com troca pendente e as de senha em texto plano", async () => {
  const antes = (await api.get("/api/admin/saude", { token: sa.token })).json.contas;
  assert.ok(antes && antes.ativas > 0);
  const pendente = await contaComSenha("Senha#Forte2026", { troca: 1 });
  const plano = await F.criarUsuario({ empresa_id: emp.id, perfil: "instrutor" });
  await F.pool.query("UPDATE usuarios SET senha = 'senhaantiga1' WHERE id = ?", [plano.id]);
  const depois = (await api.get("/api/admin/saude", { token: sa.token })).json.contas;
  assert.equal(depois.troca_pendente, antes.troca_pendente + 1);
  assert.equal(depois.senha_em_texto_plano, antes.senha_em_texto_plano + 1);
  assert.equal(depois.ativas, antes.ativas + 2);
  void pendente;
});
