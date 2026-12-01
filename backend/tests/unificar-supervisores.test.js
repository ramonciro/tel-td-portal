// Supervisor duplicado nas turmas (01/12/2026): "Âmilis" e "Amilis" viram um só, sem cruzar ambientes.
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const F = require("./helpers/fabrica");
const { iniciar } = require("./helpers/servidor");
const S = require("../src/services/unificarSupervisoresService");
const { chaveNome, escolherMelhorVariante } = require("../src/lib/nomesPessoas");

let api;
before(async () => { api = await iniciar(); });
after(async () => { await api.fechar(); await F.pool.end(); });

const gruposDe = async (empresaId) => (await S.analisar()).grupos.filter((g) => g.empresa_id === empresaId);
const supDaTurma = async (id) => (await F.pool.query("SELECT supervisor FROM treinamentos WHERE id = ?", [id]))[0][0].supervisor;

test("chave de nome ignora acento, maiúscula e espaços; a melhor variante é a acentuada", () => {
  assert.equal(chaveNome("  Âmilis  Souza "), chaveNome("amilis souza"));
  assert.equal(chaveNome("Zainá"), chaveNome("ZAINA"));
  assert.notEqual(chaveNome("Ana"), chaveNome("Anna"));
  assert.equal(escolherMelhorVariante([{ texto: "Zaina", total: 9 }, { texto: "Zainá", total: 1 }]).texto, "Zainá");
  assert.equal(escolherMelhorVariante([{ texto: "Ana Lima", total: 1 }, { texto: "ana lima", total: 5 }]).texto, "ana lima");
});

test("analisar encontra as variantes (mesmo com collation que ignora acento) e sugere o nome do cadastro", async () => {
  const e = await F.criarEmpresa();
  await F.criarUsuario({ empresa_id: e.id, perfil: "supervisor", nome: "Âmilis Costa" });
  const t1 = await F.criarTurma({ empresa_id: e.id }); const t2 = await F.criarTurma({ empresa_id: e.id }); const t3 = await F.criarTurma({ empresa_id: e.id });
  await F.pool.query("UPDATE treinamentos SET supervisor = ? WHERE id = ?", ["Âmilis Costa", t1.id]);
  await F.pool.query("UPDATE treinamentos SET supervisor = ? WHERE id = ?", ["Amilis Costa", t2.id]);
  await F.pool.query("UPDATE treinamentos SET supervisor = ? WHERE id = ?", ["amilis  costa", t3.id]);
  const g = await gruposDe(e.id);
  assert.equal(g.length, 1);
  assert.equal(g[0].variantes.length, 3);
  assert.equal(g[0].sugerido, "Âmilis Costa");
  assert.deepEqual(g[0].cadastro, ["Âmilis Costa"]);
});

test("grupo sem divergência (um único jeito de escrever, igual ao cadastro) não aparece", async () => {
  const e = await F.criarEmpresa();
  await F.criarUsuario({ empresa_id: e.id, perfil: "supervisor", nome: "Zainá Reis" });
  const t = await F.criarTurma({ empresa_id: e.id });
  await F.pool.query("UPDATE treinamentos SET supervisor = ? WHERE id = ?", ["Zainá Reis", t.id]);
  assert.equal((await gruposDe(e.id)).length, 0);
});

test("turma com uma única grafia diferente do cadastro aparece (só 1 variante, mas diverge)", async () => {
  const e = await F.criarEmpresa();
  await F.criarUsuario({ empresa_id: e.id, perfil: "supervisor", nome: "Zainá Reis" });
  const t = await F.criarTurma({ empresa_id: e.id });
  await F.pool.query("UPDATE treinamentos SET supervisor = ? WHERE id = ?", ["Zaina Reis", t.id]);
  const g = await gruposDe(e.id);
  assert.equal(g.length, 1);
  assert.equal(g[0].sugerido, "Zainá Reis");
});

test("aplicar unifica turmas e participantes do ambiente, deixa outro ambiente intacto e outros nomes em paz", async () => {
  const a = await F.criarEmpresa(); const b = await F.criarEmpresa();
  await F.criarUsuario({ empresa_id: a.id, perfil: "supervisor", nome: "Âmilis Costa" });
  const ta1 = await F.criarTurma({ empresa_id: a.id }); const ta2 = await F.criarTurma({ empresa_id: a.id }); const ta3 = await F.criarTurma({ empresa_id: a.id });
  const tb = await F.criarTurma({ empresa_id: b.id });
  await F.pool.query("UPDATE treinamentos SET supervisor = ? WHERE id = ?", ["Âmilis Costa", ta1.id]);
  await F.pool.query("UPDATE treinamentos SET supervisor = ? WHERE id = ?", ["Amilis Costa", ta2.id]);
  await F.pool.query("UPDATE treinamentos SET supervisor = ? WHERE id = ?", ["Bruno Dias", ta3.id]);
  await F.pool.query("UPDATE treinamentos SET supervisor = ? WHERE id = ?", ["Amilis Costa", tb.id]); // outro ambiente: não pode mudar
  await F.pool.query("INSERT INTO treinamento_participantes (treinamento_id, nome, supervisor) VALUES (?,?,?)", [ta2.id, "Pessoa X", "Amilis Costa"]);

  const [g] = await gruposDe(a.id);
  const r = await S.aplicar([{ id: g.id, canonico: "Âmilis Costa" }]);
  assert.equal(r.unificados, 1);
  assert.equal(await supDaTurma(ta1.id), "Âmilis Costa");
  assert.equal(await supDaTurma(ta2.id), "Âmilis Costa");
  assert.equal(await supDaTurma(ta3.id), "Bruno Dias");
  assert.equal(await supDaTurma(tb.id), "Amilis Costa", "outro ambiente intacto");
  const [[p]] = await F.pool.query("SELECT supervisor FROM treinamento_participantes WHERE treinamento_id = ?", [ta2.id]);
  assert.equal(p.supervisor, "Âmilis Costa");
  assert.equal((await gruposDe(a.id)).length, 0, "depois de unificar, o grupo some");
  assert.equal((await gruposDe(b.id)).length, 0, "o outro ambiente tem só uma grafia e nenhum cadastro: nada a unificar");
});

test("aplicar recusa nome fora das opções, grupo que não existe mais e pedido vazio — e não altera nada", async () => {
  const e = await F.criarEmpresa();
  const t1 = await F.criarTurma({ empresa_id: e.id }); const t2 = await F.criarTurma({ empresa_id: e.id });
  await F.pool.query("UPDATE treinamentos SET supervisor = ? WHERE id = ?", ["Zainá", t1.id]);
  await F.pool.query("UPDATE treinamentos SET supervisor = ? WHERE id = ?", ["Zaina", t2.id]);
  const [g] = await gruposDe(e.id);
  await assert.rejects(() => S.aplicar([{ id: g.id, canonico: "Qualquer Outro Nome" }]), (er) => er.status === 400);
  await assert.rejects(() => S.aplicar([{ id: "999999|nao-existe", canonico: "x" }]), (er) => er.status === 409);
  await assert.rejects(() => S.aplicar([]), (er) => er.status === 400);
  assert.equal(await supDaTurma(t1.id), "Zainá"); assert.equal(await supDaTurma(t2.id), "Zaina");
  await S.aplicar([{ id: g.id, canonico: "Zainá" }]);
  assert.equal(await supDaTurma(t2.id), "Zainá");
});

test("duas contas de supervisor com o mesmo nome são avisadas e o canonizador não escolhe entre elas", async () => {
  const e = await F.criarEmpresa();
  await F.criarUsuario({ empresa_id: e.id, perfil: "supervisor", nome: "Dani Luz" });
  await F.criarUsuario({ empresa_id: e.id, perfil: "supervisor", nome: "Dani  Luz" });
  const t = await F.criarTurma({ empresa_id: e.id });
  await F.pool.query("UPDATE treinamentos SET supervisor = ? WHERE id = ?", ["dani luz", t.id]);
  const [g] = await gruposDe(e.id);
  assert.equal(g.cadastro_duplicado, true);
  const canoniza = await S.criarCanonizador(e.id);
  assert.equal(canoniza("dani luz"), "dani luz", "ambíguo: só limpa espaços");
});

test("canonizador troca a grafia digitada pelo nome do cadastro do ambiente (e só dele)", async () => {
  const a = await F.criarEmpresa(); const b = await F.criarEmpresa();
  await F.criarUsuario({ empresa_id: a.id, perfil: "supervisor", nome: "Zainá Reis" });
  const ca = await S.criarCanonizador(a.id); const cb = await S.criarCanonizador(b.id);
  assert.equal(ca("  zaina   REIS "), "Zainá Reis");
  assert.equal(ca("Fulano Novo"), "Fulano Novo", "sem cadastro: mantém, só limpa espaços");
  assert.equal(cb("zaina reis"), "zaina reis", "outro ambiente não enxerga o cadastro");
  assert.equal(ca(""), "");
});

test("gravar turma pela API com outra grafia grava o nome do cadastro", async () => {
  const e = await F.criarEmpresa();
  const coord = await F.criarUsuario({ empresa_id: e.id, perfil: "coordenador" });
  await F.criarUsuario({ empresa_id: e.id, perfil: "supervisor", nome: "Âmilis Costa" });
  const turma = await F.criarTurma({ empresa_id: e.id });
  const r = await api.put(`/api/treinamentos/${turma.id}`, { supervisor: "amilis costa" }, { token: coord.token });
  assert.ok(r.status < 300, `status ${r.status}: ${r.texto}`);
  assert.equal(await supDaTurma(turma.id), "Âmilis Costa");
});

test("rotas: só o Super Admin analisa e aplica; coordenador e anônimo são barrados", async () => {
  const e = await F.criarEmpresa();
  const coord = await F.criarUsuario({ empresa_id: e.id, perfil: "coordenador" });
  const sa = await F.criarUsuario({ empresa_id: null, perfil: "super_admin" });
  assert.equal((await api.get("/api/admin/unificar-supervisores", { token: coord.token })).status, 403);
  assert.equal((await api.get("/api/admin/unificar-supervisores")).status, 401);
  assert.equal((await api.post("/api/admin/unificar-supervisores", { decisoes: [] }, { token: coord.token })).status, 403);
  const t1 = await F.criarTurma({ empresa_id: e.id }); const t2 = await F.criarTurma({ empresa_id: e.id });
  await F.pool.query("UPDATE treinamentos SET supervisor = ? WHERE id = ?", ["Zainá", t1.id]);
  await F.pool.query("UPDATE treinamentos SET supervisor = ? WHERE id = ?", ["Zaina", t2.id]);
  const lista = await api.get("/api/admin/unificar-supervisores", { token: sa.token });
  assert.equal(lista.status, 200);
  const g = lista.json.grupos.find((x) => x.empresa_id === e.id);
  assert.ok(g, "grupo do ambiente aparece");
  const ok = await api.post("/api/admin/unificar-supervisores", { decisoes: [{ id: g.id, canonico: "Zainá" }] }, { token: sa.token });
  assert.equal(ok.status, 200, ok.texto);
  assert.equal(await supDaTurma(t2.id), "Zainá");
  const vazio = await api.post("/api/admin/unificar-supervisores", { decisoes: [] }, { token: sa.token });
  assert.equal(vazio.status, 400);
});

test("rota de Treinamentos: o coordenador unifica só o próprio ambiente; assistente e anônimo são barrados", async () => {
  const a = await F.criarEmpresa(); const b = await F.criarEmpresa();
  const coord = await F.criarUsuario({ empresa_id: a.id, perfil: "coordenador" });
  const assist = await F.criarUsuario({ empresa_id: a.id, perfil: "instrutor" });
  assert.equal((await api.get("/api/treinamentos/unificar-supervisores")).status, 401);
  assert.equal((await api.get("/api/treinamentos/unificar-supervisores", { token: assist.token })).status, 403);

  const ta1 = await F.criarTurma({ empresa_id: a.id }); const ta2 = await F.criarTurma({ empresa_id: a.id });
  const tb1 = await F.criarTurma({ empresa_id: b.id }); const tb2 = await F.criarTurma({ empresa_id: b.id });
  await F.pool.query("UPDATE treinamentos SET supervisor = ? WHERE id = ?", ["Zainá", ta1.id]);
  await F.pool.query("UPDATE treinamentos SET supervisor = ? WHERE id = ?", ["Zaina", ta2.id]);
  await F.pool.query("UPDATE treinamentos SET supervisor = ? WHERE id = ?", ["Âmilis", tb1.id]);
  await F.pool.query("UPDATE treinamentos SET supervisor = ? WHERE id = ?", ["Amilis", tb2.id]);

  const lista = await api.get("/api/treinamentos/unificar-supervisores", { token: coord.token });
  assert.equal(lista.status, 200, lista.texto);
  assert.ok(lista.json.grupos.every((g) => g.empresa_id === a.id), "só enxerga o próprio ambiente");
  const g = lista.json.grupos.find((x) => x.empresa_id === a.id);
  assert.ok(g);

  // Grupo de outro ambiente: o coordenador não consegue aplicar (o id nem existe no escopo dele).
  const outro = (await S.analisar()).grupos.find((x) => x.empresa_id === b.id);
  const barrado = await api.post("/api/treinamentos/unificar-supervisores", { decisoes: [{ id: outro.id, canonico: "Âmilis" }] }, { token: coord.token });
  assert.equal(barrado.status, 409);
  assert.equal(await supDaTurma(tb2.id), "Amilis");

  const ok = await api.post("/api/treinamentos/unificar-supervisores", { decisoes: [{ id: g.id, canonico: "Zainá" }] }, { token: coord.token });
  assert.equal(ok.status, 200, ok.texto);
  assert.equal(await supDaTurma(ta2.id), "Zainá");
});
