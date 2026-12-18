// Next 16: o arquivo middleware.js virou proxy.js (18/12/2026). Se os dois existirem ao mesmo tempo o build do portal falha,
// e se sobrar só o antigo o repasse de /api volta a usar o nome obsoleto. Este teste trava os dois erros (esquecer de apagar
// o middleware.js ao subir os arquivos no GitHub, ou renomear a função errada).
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const FRONT = path.join(__dirname, "..", "..", "frontend");

test("o repasse de /api é frontend/proxy.js e o middleware.js antigo não existe mais", () => {
  assert.ok(fs.existsSync(path.join(FRONT, "proxy.js")), "faltou frontend/proxy.js");
  assert.ok(!fs.existsSync(path.join(FRONT, "middleware.js")), "apague frontend/middleware.js: com os dois arquivos o build do Next falha");
});

test("proxy.js exporta a função proxy, mantém o matcher de /api e tira os cabeçalhos de IP que vierem do navegador", () => {
  const src = fs.readFileSync(path.join(FRONT, "proxy.js"), "utf8");
  assert.match(src, /export function proxy\(/);
  assert.doesNotMatch(src, /export function middleware\(/);
  assert.match(src, /matcher: "\/api\/:path\*"/);
  assert.match(src, /headers\.delete\("x-td-proxy"\)/);
  assert.match(src, /headers\.delete\("x-td-ip"\)/);
});

test("o limite de corpo do repasse (uploads) continua acima do maior limite do backend (25 MB)", () => {
  const cfg = fs.readFileSync(path.join(FRONT, "next.config.js"), "utf8");
  const m = cfg.match(/proxyClientMaxBodySize:\s*"(\d+)mb"/);
  assert.ok(m, "faltou proxyClientMaxBodySize no next.config.js");
  assert.ok(Number(m[1]) > 25, `limite do repasse (${m[1]} MB) precisa passar de 25 MB`);
});
