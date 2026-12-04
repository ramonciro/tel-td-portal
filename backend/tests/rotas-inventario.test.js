// Inventário das rotas (03/12/2026): trava contra rota perdida, duplicada, fora de ordem ou com middleware a menos
// quando o index.js é dividido em arquivos. Compara a lista COMPLETA, na ordem de registro, com a de referência.
// Rota nova de propósito? Rode:  ATUALIZAR_BASELINE=1 node --test tests/rotas-inventario.test.js  e confira o diff.
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const F = require("./helpers/fabrica");
const { iniciar } = require("./helpers/servidor");

const BASELINE = path.join(__dirname, "rotas-inventario.baseline.json");
let api;
before(async () => { api = await iniciar(); });
after(async () => { await api.fechar(); await F.pool.end(); });

function prefixoDe(layer) {
  const fonte = layer.regexp && layer.regexp.source;
  if (!fonte || fonte === "^\\/?(?=\\/|$)" || fonte === "^\\/?$") return "";
  return fonte.replace(/^\^/, "").replace(/\\\/\?\(\?=\\\/\|\$\)$/, "").replace(/\\\/\?\$$/, "").replace(/\\\//g, "/");
}

function achatar(pilha, prefixo = "", saida = []) {
  for (const layer of pilha) {
    if (layer.route) {
      const metodos = Object.keys(layer.route.methods).filter((m) => layer.route.methods[m]).map((m) => m.toUpperCase()).sort().join(",");
      saida.push(`${metodos} ${prefixo}${layer.route.path} [${layer.route.stack.length}]`);
    } else if (layer.name === "router" && layer.handle && layer.handle.stack) {
      achatar(layer.handle.stack, prefixo + prefixoDe(layer), saida);
    } else {
      saida.push(`USE ${prefixo}${prefixoDe(layer)} ${layer.name || "anonima"}`);
    }
  }
  return saida;
}

test("a lista de rotas (método, caminho, nº de middlewares e ordem) não mudou", () => {
  const atual = achatar(api.app._router.stack);
  if (process.env.ATUALIZAR_BASELINE === "1" || !fs.existsSync(BASELINE)) {
    fs.writeFileSync(BASELINE, JSON.stringify(atual, null, 1) + "\n");
    return;
  }
  const antes = JSON.parse(fs.readFileSync(BASELINE, "utf8"));
  const falta = antes.filter((r) => !atual.includes(r));
  const sobra = atual.filter((r) => !antes.includes(r));
  assert.deepEqual({ falta, sobra }, { falta: [], sobra: [] }, "rotas que sumiram ou apareceram");
  assert.deepEqual(atual, antes, "mesmas rotas, mas em outra ordem (a ordem importa: /:id captura o que vem depois)");
});
