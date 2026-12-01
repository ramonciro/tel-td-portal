const test = require("node:test");
const assert = require("node:assert/strict");
const { criarOpcoes, melhorRotulo, chaveNome } = require("../src/lib/nomesPessoas");

test("opções de filtro: Âmilis e Amilis viram uma só, com a grafia acentuada", () => {
  const o = criarOpcoes();
  ["Amilis", "Âmilis", "amilis ", "Zaina", "Zainá", "", null, "Bruno"].forEach((x) => o.add(x));
  assert.deepEqual(o.lista(), ["Âmilis", "Bruno", "Zainá"]);
});

test("rótulo: fica o que tem mais acento; chave ignora acento e espaço repetido", () => {
  assert.equal(melhorRotulo("Amilis", "Âmilis"), "Âmilis");
  assert.equal(melhorRotulo("Âmilis", "Amilis"), "Âmilis");
  assert.equal(chaveNome("  Zainá   Souza "), chaveNome("zaina souza"));
});
