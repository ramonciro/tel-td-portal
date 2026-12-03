// Ações da "Localizar pessoa" (03/12/2026): corrigir cadastro, mesclar, trocar na turma. Só coordenação, sempre dentro do ambiente.
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const F = require("./helpers/fabrica");
const { iniciar } = require("./helpers/servidor");

let api;
before(async () => { api = await iniciar(); });
after(async () => { await api.fechar(); await F.pool.end(); });

async function pessoa(empresaId, { nome, matricula = null, cpf = null, cliente = null }) {
  const [r] = await F.pool.query(
    "INSERT INTO pessoas (empresa_id, nome, matricula, cpf, cliente, status_identidade) VALUES (?,?,?,?,?,?)",
    [empresaId, nome, matricula, cpf, cliente, cpf ? "confirmada" : "provisoria"]
  );
  return r.insertId;
}
async function naTurma(turma, pessoaId, nome, matricula = null, cpf = null) {
  const [r] = await F.pool.query(
    "INSERT INTO treinamento_participantes (treinamento_id, nome, matricula, cpf, cliente, pessoa_id) VALUES (?,?,?,?,?,?)",
    [turma.id, nome, matricula, cpf, turma.cliente, pessoaId]
  );
  await F.pool.query("UPDATE treinamentos SET participantes = (SELECT COUNT(*) FROM treinamento_participantes WHERE treinamento_id = ?) WHERE id = ?", [turma.id, turma.id]);
  return r.insertId;
}
async function ambiente() {
  const e = await F.criarEmpresa();
  const coord = await F.criarUsuario({ empresa_id: e.id, perfil: "coordenador" });
  return { e, coord };
}
const um = async (sql, p = []) => (await F.pool.query(sql, p))[0][0];
const auditoria = async (entidade, id, acao) => (await F.pool.query("SELECT * FROM auditoria_log WHERE entidade = ? AND entidade_id = ? AND acao = ?", [entidade, id, acao]))[0];

test("só o coordenador age; assistente, instrutor e treinando só consultam", async () => {
  const { e, coord } = await ambiente();
  const assist = await F.criarUsuario({ empresa_id: e.id, perfil: "assistente_treinamento" });
  const instr = await F.criarUsuario({ empresa_id: e.id, perfil: "instrutor" });
  const a = await pessoa(e.id, { nome: "Ana Lima", matricula: "1" });
  const b = await pessoa(e.id, { nome: "Ana Lima", matricula: "2" });
  for (const u of [assist, instr]) {
    assert.equal((await api.patch(`/api/pessoas/${a}`, { nome: "X" }, { token: u.token })).status, 403);
    assert.equal((await api.post("/api/pessoas/mesclar", { manter_id: a, remover_id: b }, { token: u.token })).status, 403);
    assert.equal((await api.post("/api/pessoas/trocar-na-turma", { participante_id: 1, pessoa_destino_id: a }, { token: u.token })).status, 403);
    assert.equal((await api.get(`/api/pessoas/${a}/turmas`, { token: u.token })).status, 403);
  }
  assert.equal((await api.patch(`/api/pessoas/${a}`, { cliente: "Safra" }, { token: coord.token })).status, 200);
});

test("corrigir: muda matrícula e CPF, copia nas linhas das turmas e deixa o nome da turma como está", async () => {
  const { e, coord } = await ambiente();
  const turma = await F.criarTurma({ empresa_id: e.id, cliente: "Safra" });
  const id = await pessoa(e.id, { nome: "Mateus Nonato", matricula: "151303", cliente: "Safra" });
  const tp = await naTurma(turma, id, "Mateus Nonato", "151303");

  const r = await api.patch(`/api/pessoas/${id}`, { nome: "Mateus Felipe Lima Nonato", matricula: "151330", cpf: "036.713.735-63" }, { token: coord.token });
  assert.equal(r.status, 200, r.texto);
  assert.equal(r.json.alterado, true);
  assert.equal(r.json.nome_nas_turmas_mantido, true);
  const p = await um("SELECT * FROM pessoas WHERE id = ?", [id]);
  assert.equal(p.nome, "Mateus Felipe Lima Nonato");
  assert.equal(p.matricula, "151330");
  assert.equal(p.cpf, "03671373563");
  assert.equal(p.status_identidade, "confirmada");
  const linha = await um("SELECT * FROM treinamento_participantes WHERE id = ?", [tp]);
  assert.equal(linha.matricula, "151330", "matrícula copiada na turma");
  assert.equal(linha.cpf, "03671373563");
  assert.equal(linha.nome, "Mateus Nonato", "nome da turma não muda (presença e certificado dependem dele)");
  assert.equal((await auditoria("pessoa", id, "editar")).length, 1);

  const igual = await api.patch(`/api/pessoas/${id}`, { matricula: "151330" }, { token: coord.token });
  assert.equal(igual.json.alterado, false, "sem mudança, nada é gravado");

  const limpa = await api.patch(`/api/pessoas/${id}`, { cpf: "" }, { token: coord.token });
  assert.equal(limpa.status, 200);
  assert.equal((await um("SELECT status_identidade s, cpf FROM pessoas WHERE id = ?", [id])).s, "provisoria");
});

test("corrigir: recusa matrícula/CPF de outra pessoa, CPF inválido e nome em branco", async () => {
  const { e, coord } = await ambiente();
  const a = await pessoa(e.id, { nome: "Carla Souza", matricula: "500", cliente: "Safra", cpf: "03671373563" });
  const b = await pessoa(e.id, { nome: "Beatriz Lima", matricula: "600", cliente: "Safra" });
  const c = await pessoa(e.id, { nome: "Diego Reis", matricula: "500", cliente: "Mercantil" });

  const m = await api.patch(`/api/pessoas/${b}`, { matricula: "0500" }, { token: coord.token });
  assert.equal(m.status, 409);
  assert.equal(m.json.conflito.id, a);
  assert.match(m.json.message, /cadastro nº/);
  // Mesma matrícula em OUTRO cliente é permitida (é a mesma regra da inclusão em turma)
  const dif = await api.patch(`/api/pessoas/${b}`, { matricula: "500", cliente: "Itaú" }, { token: coord.token });
  assert.equal(dif.status, 200, dif.texto);
  assert.equal((await um("SELECT matricula FROM pessoas WHERE id = ?", [c])).matricula, "500");

  const cpf = await api.patch(`/api/pessoas/${c}`, { cpf: "036.713.735-63" }, { token: coord.token });
  assert.equal(cpf.status, 409);
  assert.equal(cpf.json.conflito.id, a);
  assert.equal((await api.patch(`/api/pessoas/${c}`, { cpf: "123" }, { token: coord.token })).status, 400);
  assert.equal((await api.patch(`/api/pessoas/${c}`, { nome: "   " }, { token: coord.token })).status, 400);
});

test("mesclar: a prévia mostra o que muda e não grava nada; confirmar junta tudo e apaga o duplicado", async () => {
  const { e, coord } = await ambiente();
  const t1 = await F.criarTurma({ empresa_id: e.id, cliente: "Safra" });
  const t2 = await F.criarTurma({ empresa_id: e.id, cliente: "Safra" });
  const manter = await pessoa(e.id, { nome: "Alessandra Vieira da Silva Dias", matricula: "153109", cliente: "Mercantil" });
  const dup = await pessoa(e.id, { nome: "Alessandra Vieira Dias", matricula: "0153109", cpf: "03671373563" });
  const tp1 = await naTurma(t1, manter, "Alessandra Vieira da Silva Dias", "153109");
  const tp2 = await naTurma(t2, dup, "Alessandra Vieira Dias", "0153109", "03671373563");
  const conta = await F.criarUsuario({ empresa_id: e.id, perfil: "treinando", nome: "Alessandra Vieira Dias" });
  await F.pool.query("UPDATE usuarios SET pessoa_id = ? WHERE id = ?", [dup, conta.id]);

  const previa = await api.post("/api/pessoas/mesclar", { manter_id: manter, remover_id: dup }, { token: coord.token });
  assert.equal(previa.status, 200, previa.texto);
  assert.equal(previa.json.simulacao, true);
  assert.equal(previa.json.pode_mesclar, true);
  assert.equal(previa.json.mesclado, false);
  assert.deepEqual(previa.json.movimentos.map((m) => [m.tabela, m.linhas]).sort(), [["treinamento_participantes", 1], ["usuarios", 1]]);
  assert.equal(previa.json.resultado.cpf, "03671373563", "o CPF do duplicado completa o cadastro que fica");
  assert.equal((await um("SELECT COUNT(*) n FROM pessoas WHERE id = ?", [dup])).n, 1, "prévia não apaga");
  assert.equal((await um("SELECT pessoa_id FROM treinamento_participantes WHERE id = ?", [tp2])).pessoa_id, dup, "prévia não move");

  const r = await api.post("/api/pessoas/mesclar", { manter_id: manter, remover_id: dup, confirmar: true }, { token: coord.token });
  assert.equal(r.status, 200, r.texto);
  assert.equal(r.json.mesclado, true);
  assert.equal((await um("SELECT COUNT(*) n FROM pessoas WHERE id = ?", [dup])).n, 0);
  assert.equal((await um("SELECT pessoa_id FROM treinamento_participantes WHERE id = ?", [tp2])).pessoa_id, manter);
  assert.equal((await um("SELECT nome FROM treinamento_participantes WHERE id = ?", [tp2])).nome, "Alessandra Vieira Dias", "nome da turma intacto");
  assert.equal((await um("SELECT pessoa_id FROM usuarios WHERE id = ?", [conta.id])).pessoa_id, manter);
  assert.equal((await um("SELECT pessoa_id FROM treinamento_participantes WHERE id = ?", [tp1])).pessoa_id, manter);
  const p = await um("SELECT * FROM pessoas WHERE id = ?", [manter]);
  assert.equal(p.cpf, "03671373563");
  assert.equal(p.status_identidade, "confirmada");
  assert.equal(p.matricula, "153109");
  assert.equal((await auditoria("pessoa", manter, "mesclar")).length, 1);
});

test("mesclar: trava com CPF diferente, mesma turma, ids iguais; e conflito de registro igual não deixa mesclar pela metade", async () => {
  const { e, coord } = await ambiente();
  const turma = await F.criarTurma({ empresa_id: e.id, cliente: "Safra" });
  const a = await pessoa(e.id, { nome: "Pessoa A", cpf: "03671373563" });
  const b = await pessoa(e.id, { nome: "Pessoa B", cpf: "52998224725" });
  const x = await api.post("/api/pessoas/mesclar", { manter_id: a, remover_id: b, confirmar: true }, { token: coord.token });
  assert.equal(x.json.pode_mesclar, false);
  assert.match(x.json.bloqueios[0], /CPF diferente/);
  assert.equal((await um("SELECT COUNT(*) n FROM pessoas WHERE id = ?", [b])).n, 1, "não apagou");
  assert.equal((await api.post("/api/pessoas/mesclar", { manter_id: a, remover_id: a }, { token: coord.token })).status, 400);

  const c = await pessoa(e.id, { nome: "Pessoa C" });
  const d = await pessoa(e.id, { nome: "Pessoa D" });
  await naTurma(turma, c, "Pessoa C");
  await naTurma(turma, d, "Pessoa D");
  const mesma = await api.post("/api/pessoas/mesclar", { manter_id: c, remover_id: d, confirmar: true }, { token: coord.token });
  assert.equal(mesma.json.pode_mesclar, false);
  assert.match(mesma.json.bloqueios[0], /mesma turma/);

  // Registro igual nos dois (participação no mesmo evento do Núcleo): trava e desfaz tudo, inclusive o que já tinha sido movido.
  const t2 = await F.criarTurma({ empresa_id: e.id, cliente: "Safra" });
  const f = await pessoa(e.id, { nome: "Pessoa F" });
  const g = await pessoa(e.id, { nome: "Pessoa G" });
  const tpG = await naTurma(t2, g, "Pessoa G");
  const [at] = await F.pool.query("INSERT INTO nusp_atividades (empresa_id, tipo, tema, horas, status, origem) VALUES (?, 'palestra', 'Tema', 1, 'realizada', 'manual')", [e.id]);
  for (const pid of [f, g]) {
    await F.pool.query("INSERT INTO nusp_participacoes (empresa_id, atividade_id, pessoa_id, nome, matricula, presenca, concluiu) VALUES (?,?,?,?,?,?,0)", [e.id, at.insertId, pid, `P${pid}`, "", "presente"]);
  }
  const dup = await api.post("/api/pessoas/mesclar", { manter_id: f, remover_id: g, confirmar: true }, { token: coord.token });
  assert.equal(dup.status, 200, dup.texto);
  assert.equal(dup.json.mesclado, false);
  assert.match(dup.json.bloqueios.join(" "), /Núcleo/);
  assert.equal((await um("SELECT pessoa_id FROM treinamento_participantes WHERE id = ?", [tpG])).pessoa_id, g, "nada foi movido");
  assert.equal((await um("SELECT COUNT(*) n FROM pessoas WHERE id = ?", [g])).n, 1);
});

test("trocar na turma: mostra o que muda, só confirma sem histórico e troca a pessoa do participante", async () => {
  const { e, coord } = await ambiente();
  const turma = await F.criarTurma({ empresa_id: e.id, cliente: "Safra" });
  const errada = await pessoa(e.id, { nome: "Maria Errada", matricula: "10" });
  const certa = await pessoa(e.id, { nome: "Maria Certa", matricula: "20", cpf: "03671373563", cliente: "Safra" });
  const tp = await naTurma(turma, errada, "Maria Errada", "10");
  const aula = await F.criarAula(turma, "2026-11-03");
  await F.pool.query("INSERT INTO presenca_aulas (empresa_id, turma_aula_id, treinamento_id, data_aula, treinando_nome, status) VALUES (?,?,?,?,?, 'pendente')", [e.id, aula.id, turma.id, "2026-11-03", "Maria Errada"]);
  assert.equal((await um("SELECT COUNT(*) n FROM presenca_aulas WHERE treinamento_id = ? AND treinando_nome = 'Maria Errada'", [turma.id])).n, 1, "preparação: chamada pendente existe");

  const lista = await api.get(`/api/pessoas/${errada}/turmas`, { token: coord.token });
  assert.equal(lista.status, 200);
  assert.equal(lista.json.turmas[0].pode_trocar, true);

  const previa = await api.post("/api/pessoas/trocar-na-turma", { participante_id: tp, pessoa_destino_id: certa }, { token: coord.token });
  assert.equal(previa.json.simulacao, true);
  assert.equal(previa.json.pode_trocar, true);
  assert.equal((await um("SELECT pessoa_id FROM treinamento_participantes WHERE id = ?", [tp])).pessoa_id, errada, "prévia não grava");

  const r = await api.post("/api/pessoas/trocar-na-turma", { participante_id: tp, pessoa_destino_id: certa, confirmar: true }, { token: coord.token });
  assert.equal(r.json.trocado, true);
  const linha = await um("SELECT * FROM treinamento_participantes WHERE id = ?", [tp]);
  assert.equal(linha.pessoa_id, certa);
  assert.equal(linha.nome, "Maria Certa");
  assert.equal(linha.matricula, "20");
  assert.equal(linha.cpf, "03671373563");
  assert.equal((await um("SELECT COUNT(*) n FROM presenca_aulas WHERE treinamento_id = ? AND treinando_nome = 'Maria Errada'", [turma.id])).n, 0, "chamada pendente acompanha a nova pessoa");
  assert.equal((await um("SELECT COUNT(*) n FROM presenca_aulas WHERE treinamento_id = ? AND treinando_nome = 'Maria Certa'", [turma.id])).n, 1);
  assert.equal((await auditoria("treinamento_participante", tp, "editar")).length, 1);
});

test("trocar na turma: recusa quando há histórico, quando a pessoa já está na turma e entre ambientes", async () => {
  const { e, coord } = await ambiente();
  const outro = await F.criarEmpresa();
  const turma = await F.criarTurma({ empresa_id: e.id, cliente: "Safra" });
  const a = await pessoa(e.id, { nome: "Com Presença" });
  const b = await pessoa(e.id, { nome: "Quem Entra" });
  const jaEsta = await pessoa(e.id, { nome: "Já Está" });
  const estranha = await pessoa(outro.id, { nome: "De Outro Ambiente" });
  const tp = await naTurma(turma, a, "Com Presença");
  await naTurma(turma, jaEsta, "Já Está");

  await F.pool.query("UPDATE treinamento_participantes SET status_presenca = 'presente' WHERE id = ?", [tp]);
  const comHist = await api.post("/api/pessoas/trocar-na-turma", { participante_id: tp, pessoa_destino_id: b, confirmar: true }, { token: coord.token });
  assert.equal(comHist.json.pode_trocar, false);
  assert.match(comHist.json.bloqueios.join(" "), /presença/);
  assert.equal((await um("SELECT pessoa_id FROM treinamento_participantes WHERE id = ?", [tp])).pessoa_id, a);

  await F.pool.query("UPDATE treinamento_participantes SET status_presenca = 'pendente' WHERE id = ?", [tp]);
  const ja = await api.post("/api/pessoas/trocar-na-turma", { participante_id: tp, pessoa_destino_id: jaEsta, confirmar: true }, { token: coord.token });
  assert.equal(ja.json.pode_trocar, false);
  assert.match(ja.json.bloqueios[0], /já está nesta turma/);

  assert.equal((await api.post("/api/pessoas/trocar-na-turma", { participante_id: tp, pessoa_destino_id: estranha, confirmar: true }, { token: coord.token })).status, 404);
});

test("nenhuma ação atravessa ambientes", async () => {
  const { e, coord } = await ambiente();
  const outro = await F.criarEmpresa();
  const dele = await pessoa(outro.id, { nome: "Do Outro", matricula: "9", cpf: "03671373563" });
  const meu = await pessoa(e.id, { nome: "Meu" });
  assert.equal((await api.patch(`/api/pessoas/${dele}`, { nome: "Invadido" }, { token: coord.token })).status, 404);
  assert.equal((await api.get(`/api/pessoas/${dele}/turmas`, { token: coord.token })).status, 404);
  assert.equal((await api.post("/api/pessoas/mesclar", { manter_id: meu, remover_id: dele, confirmar: true }, { token: coord.token })).status, 404);
  assert.equal((await api.post("/api/pessoas/mesclar", { manter_id: dele, remover_id: meu, confirmar: true }, { token: coord.token })).status, 404);
  assert.equal((await um("SELECT nome FROM pessoas WHERE id = ?", [dele])).nome, "Do Outro");
  assert.equal((await um("SELECT COUNT(*) n FROM pessoas WHERE id = ?", [meu])).n, 1);
  // CPF igual em outro ambiente não conta como conflito
  assert.equal((await api.patch(`/api/pessoas/${meu}`, { cpf: "036.713.735-63" }, { token: coord.token })).status, 200);
});
