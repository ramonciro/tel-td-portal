// Sino de avisos (30/11/2026): a consulta automática (a cada 5 min) responde na hora e atualiza por trás;
// abrir o sino, a primeira consulta e quem ficou muito tempo fora continuam esperando a conta (dados frescos).
const { test, beforeEach, after } = require("node:test");
const assert = require("node:assert/strict");
const svc = require("../src/services/avisosService");

let execucoes, destravar, falhar;
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));
const U = (id) => ({ id, perfil: "coordenador", nome: "Teste" });

beforeEach(() => {
  execucoes = 0; falhar = false; destravar = null;
  svc._zerarSincronizacao();
  svc._impl.executar = async () => {
    execucoes += 1;
    await new Promise((r) => { destravar = r; setTimeout(r, 80); });
    if (falhar) throw new Error("banco fora");
  };
});
after(async () => { svc._zerarSincronizacao(); await require("../src/lib/db").end(); });

test("primeira consulta (sem sincronização anterior) espera a conta, mesmo em segundo plano", async () => {
  const t0 = Date.now();
  await svc.sincronizar(U(1), 7, { segundoPlano: true });
  assert.equal(execucoes, 1);
  assert.ok(Date.now() - t0 >= 70, "esperou o trabalho terminar");
});

test("consulta automática depois de uma sincronização recente responde na hora e atualiza por trás", async () => {
  await svc.sincronizar(U(2), 7, { forcar: true }); // 1ª, completa
  assert.equal(execucoes, 1);
  const t0 = Date.now();
  await svc.sincronizar(U(2), 7, { forcar: false, segundoPlano: true }); // dentro de 60 s: não faz nada
  assert.equal(execucoes, 1, "dentro do intervalo mínimo não roda de novo");
  assert.ok(Date.now() - t0 < 30);
});

test("forçar (abrir o sino) sempre espera, mesmo pedindo segundo plano", async () => {
  await svc.sincronizar(U(3), 7, { forcar: true });
  const t0 = Date.now();
  await svc.sincronizar(U(3), 7, { forcar: true, segundoPlano: true });
  assert.equal(execucoes, 2);
  assert.ok(Date.now() - t0 >= 70, "esperou");
});

test("depois do intervalo mínimo, segundo plano devolve na hora e o trabalho termina sozinho", async () => {
  await svc.sincronizar(U(4), 7, { forcar: true });
  // simula passagem de 5 minutos: o intervalo mínimo é de 60 s
  const real = Date.now;
  Date.now = () => real() + 5 * 60 * 1000;
  try {
    const t0 = real();
    await svc.sincronizar(U(4), 7, { segundoPlano: true });
    assert.ok(real() - t0 < 40, "respondeu sem esperar a conta");
    assert.equal(execucoes, 2, "o trabalho foi disparado");
    await esperar(120);
  } finally { Date.now = real; }
});

test("quem ficou mais de 30 minutos fora espera a conta (aviso fresco)", async () => {
  await svc.sincronizar(U(5), 7, { forcar: true });
  const real = Date.now;
  Date.now = () => real() + 40 * 60 * 1000;
  try {
    const t0 = real();
    await svc.sincronizar(U(5), 7, { segundoPlano: true });
    assert.ok(real() - t0 >= 70, "esperou");
    assert.equal(execucoes, 2);
  } finally { Date.now = real; }
});

test("não roda duas atualizações ao mesmo tempo para a mesma pessoa", async () => {
  await svc.sincronizar(U(6), 7, { forcar: true });
  const real = Date.now;
  Date.now = () => real() + 5 * 60 * 1000;
  try {
    await svc.sincronizar(U(6), 7, { segundoPlano: true }); // dispara por trás
    await svc.sincronizar(U(6), 7, { forcar: true });        // pedido manual enquanto a outra roda: não duplica
    assert.equal(execucoes, 2);
    await esperar(120);
  } finally { Date.now = real; }
});

test("erro na atualização por trás não derruba nada e libera para a próxima", async () => {
  await svc.sincronizar(U(7), 7, { forcar: true });
  const real = Date.now;
  Date.now = () => real() + 5 * 60 * 1000;
  try {
    falhar = true;
    await svc.sincronizar(U(7), 7, { segundoPlano: true }); // não lança
    await esperar(120);
    falhar = false;
    Date.now = () => real() + 11 * 60 * 1000;
    await svc.sincronizar(U(7), 7, { forcar: true });
    assert.equal(execucoes, 3);
  } finally { Date.now = real; }
});

test("erro na atualização em primeiro plano chega ao chamador (a rota responde 'indisponível')", async () => {
  falhar = true;
  await assert.rejects(() => svc.sincronizar(U(8), 7, { forcar: true }), /banco fora/);
  falhar = false;
  await svc.sincronizar(U(8), 7, { forcar: true }); // liberou o "em andamento"
  assert.equal(execucoes, 2);
});
