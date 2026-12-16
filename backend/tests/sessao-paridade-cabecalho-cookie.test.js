// Paridade entre as duas formas de se identificar: token no cabeçalho (Authorization: Bearer) e cookie httpOnly (td_sessao).
// Para cada perfil e cada rota GET sem parâmetro, a API tem que responder IGUAL nas duas: mesmo status e, quando 200, mesmo corpo.
// Pegaria o incidente de 04/12/2026 (o clientMiddleware só lia o cabeçalho: pelo cookie, RH e Núcleo caíam em "sem ambiente").
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const F = require("./helpers/fabrica");
const { iniciar } = require("./helpers/servidor");
const { listar } = require("./helpers/rotas");
const { semearTodasAsTabelas } = require("./helpers/semente");

const PERFIS = [
  "coordenador", "supervisor", "instrutor", "treinando", "analista_conteudo", "metodologia",
  "coordenador_rs", "gestor_rs", "coordenador_nusp", "analista_nusp", "gestor_nusp",
  "coordenador_rh", "analista_rh", "gestor_rh", "cliente_rh", "coaching",
  "superintendente", "assistente_treinamento",
];
const IGNORAR = /\/(logout|zerar|backup)\b|^\/api\/health/i;

let porCabecalho, porCookie, rotas, usuarios, comparacoes, diferencas, statusDiferentes, ok200;

// Compara o conteúdo sem depender da ordem das linhas: várias rotas de analytics ordenam por um valor que empata
// (sem critério de desempate), então duas chamadas IDÊNTICAS, mesmo no mesmo modo, podem trazer linhas empatadas em ordem
// diferente. Isso é ruído do banco, não de identificação. Campos de relógio também são desconsiderados.
function canonico(no) {
  if (Array.isArray(no)) return no.map(canonico).map((x) => JSON.stringify(x)).sort();
  if (no && typeof no === "object") {
    return Object.fromEntries(Object.entries(no)
      .filter(([k]) => !/^(gerado_em|atualizado_em|agora|timestamp|hora|server_time|uptime|uptime_s|request_id|duracao_ms|tempo_ms)$/i.test(k))
      .map(([k, v]) => [k, canonico(v)]));
  }
  return no;
}
// Corpo que não é JSON (planilhas .xlsx): o zip leva a data/hora de geração dentro, então só o status é cobrado.
// Rankings de analytics (/api/analytics/*) ordenam por valores que empatam e cortam em N linhas: com empate na borda, duas
// chamadas idênticas já trazem linhas diferentes. Nessas rotas só se compara a FORMA da resposta (chaves do nível de cima).
const forma = (j) => JSON.stringify(Array.isArray(j) ? ["lista"] : j && typeof j === "object" ? Object.keys(j).sort() : typeof j);
function conteudoIgual(a, b, caminho) {
  if (!(a.json && b.json)) return true;
  if (/^\/api\/analytics\//.test(caminho)) return forma(a.json) === forma(b.json);
  return JSON.stringify(canonico(a.json)) === JSON.stringify(canonico(b.json));
}

before(async () => {
  porCabecalho = await iniciar({ via: "cabecalho" });
  porCookie = await iniciar({ via: "cookie" });
  const marca = Math.random().toString(36).slice(2, 7).toUpperCase();
  const emp = await F.criarEmpresa(`ZZP${marca}Ambiente`);
  await semearTodasAsTabelas(emp.id, `ZZP${marca}`, 9001);
  usuarios = {};
  for (const p of PERFIS) usuarios[p] = await F.criarUsuario({ empresa_id: emp.id, perfil: p, nome: `ZZP${marca}${p}` });
  rotas = listar(porCabecalho.app).filter((r) => r.metodo === "GET" && !r.caminho.includes(":") && !IGNORAR.test(r.caminho));

  comparacoes = 0; ok200 = 0; diferencas = []; statusDiferentes = [];
  for (const perfil of PERFIS) {
    const token = usuarios[perfil].token;
    for (const r of rotas) {
      const a = await porCabecalho.get(r.caminho, { token });
      const b = await porCookie.get(r.caminho, { token });
      comparacoes += 1;
      if (a.status !== b.status) { statusDiferentes.push(`${perfil} GET ${r.caminho}: cabeçalho=${a.status} cookie=${b.status}`); continue; }
      if (a.status === 200) {
        ok200 += 1;
        if (!conteudoIgual(a, b, r.caminho)) diferencas.push(`${perfil} GET ${r.caminho}`);
      }
    }
  }
});
after(async () => { await porCabecalho.fechar(); await porCookie.fechar(); await F.pool.end(); });

test("a comparação enxerga rotas de verdade (muitas respostas 200 nos dois modos)", () => {
  console.log(`# ${comparacoes} pares de chamadas em ${rotas.length} rotas × ${PERFIS.length} perfis; ${ok200} com 200`);
  assert.ok(rotas.length >= 100, `só ${rotas.length} rotas GET sem parâmetro`);
  assert.ok(ok200 >= comparacoes * 0.15, `só ${ok200} de ${comparacoes} respostas 200 — a identificação pode não estar valendo`);
});

test("cabeçalho e cookie recebem o MESMO status em todas as rotas GET, para todos os perfis", () => {
  assert.deepEqual(statusDiferentes, [], `Status diferente entre cabeçalho e cookie:\n${statusDiferentes.join("\n")}`);
});

test("cabeçalho e cookie recebem o MESMO conteúdo nas rotas que respondem 200", () => {
  assert.deepEqual(diferencas, [], `Conteúdo diferente entre cabeçalho e cookie:\n${diferencas.join("\n")}`);
});
