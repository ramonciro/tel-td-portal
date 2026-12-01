/**
 * unificarSupervisoresService.js — acaba com supervisor duplicado nas turmas (01/12/2026).
 *
 * O nome do supervisor é gravado como TEXTO nas turmas, nos participantes e nas jornadas. Quando o mesmo
 * supervisor aparece com grafias diferentes ("Âmilis" / "Amilis"), filtros e relatórios mostram duas pessoas.
 *
 *  - analisar(): só leitura. Agrupa por ambiente + nome sem acento/maiúscula e mostra cada variante com a
 *    contagem de registros, o nome sugerido (o do cadastro de usuários, se houver) e se há duas contas iguais.
 *  - aplicar(): grava o nome escolhido em todas as variantes do grupo, tudo ou nada, e nunca cruza ambientes.
 *  - criarCanonizador(): usado nas gravações novas para trocar a grafia digitada pelo nome do cadastro.
 *
 * Os agrupamentos usam HEX(coluna) de propósito: a collation do banco ignora acento ("Âmilis" = "Amilis"),
 * então um GROUP BY comum juntaria as variantes e esconderia justamente o que queremos ver.
 */
const pool = require("../lib/db");
const { chaveNome, limparEspacos, escolherMelhorVariante } = require("../lib/nomesPessoas");

const FONTES = [
  {
    id: "turmas", rotulo: "Turmas",
    listar: `SELECT empresa_id, HEX(supervisor) AS h, COUNT(*) AS n FROM treinamentos
              WHERE supervisor IS NOT NULL AND TRIM(supervisor) <> '' GROUP BY empresa_id, HEX(supervisor)`,
    atualizar: `UPDATE treinamentos SET supervisor = ? WHERE empresa_id <=> ? AND HEX(supervisor) IN (?)`,
  },
  {
    id: "participantes", rotulo: "Participantes das turmas",
    listar: `SELECT t.empresa_id AS empresa_id, HEX(tp.supervisor) AS h, COUNT(*) AS n
               FROM treinamento_participantes tp JOIN treinamentos t ON t.id = tp.treinamento_id
              WHERE tp.supervisor IS NOT NULL AND TRIM(tp.supervisor) <> '' GROUP BY t.empresa_id, HEX(tp.supervisor)`,
    atualizar: `UPDATE treinamento_participantes tp JOIN treinamentos t ON t.id = tp.treinamento_id
                   SET tp.supervisor = ? WHERE t.empresa_id <=> ? AND HEX(tp.supervisor) IN (?)`,
  },
  {
    id: "jornadas", rotulo: "Participantes de jornadas",
    listar: `SELECT empresa_id, HEX(supervisor) AS h, COUNT(*) AS n FROM jornada_participantes
              WHERE supervisor IS NOT NULL AND TRIM(supervisor) <> '' GROUP BY empresa_id, HEX(supervisor)`,
    atualizar: `UPDATE jornada_participantes SET supervisor = ? WHERE empresa_id <=> ? AND HEX(supervisor) IN (?)`,
  },
];

const deHex = (h) => Buffer.from(String(h), "hex").toString("utf8");
const chaveGrupo = (empresaId, chave) => `${empresaId ?? "global"}|${chave}`;

async function supervisoresCadastrados(db = pool) {
  const [rows] = await db.query("SELECT id, empresa_id, nome FROM usuarios WHERE perfil = 'supervisor' AND ativo = 1");
  const mapa = new Map(); // chaveGrupo -> [{id, nome}]
  for (const r of rows) {
    const k = chaveGrupo(r.empresa_id, chaveNome(r.nome));
    if (!mapa.has(k)) mapa.set(k, []);
    mapa.get(k).push({ id: r.id, nome: r.nome });
  }
  return mapa;
}

async function analisar({ empresaId = null } = {}) {
  const grupos = new Map(); // chaveGrupo -> { empresa_id, chave, variantes: Map(texto -> {texto,total,por_fonte}) }
  for (const f of FONTES) {
    const [rows] = await pool.query(f.listar);
    for (const r of rows) {
      const texto = deHex(r.h);
      const chave = chaveNome(texto);
      if (!chave) continue;
      const k = chaveGrupo(r.empresa_id, chave);
      if (!grupos.has(k)) grupos.set(k, { empresa_id: r.empresa_id ?? null, chave, variantes: new Map() });
      const g = grupos.get(k);
      if (!g.variantes.has(texto)) g.variantes.set(texto, { texto, total: 0, por_fonte: {} });
      const v = g.variantes.get(texto);
      v.total += Number(r.n);
      v.por_fonte[f.id] = (v.por_fonte[f.id] || 0) + Number(r.n);
    }
  }
  const cadastrados = await supervisoresCadastrados();
  const [empresas] = await pool.query("SELECT id, nome FROM empresas");
  const nomeEmpresa = new Map(empresas.map((e) => [e.id, e.nome]));

  const saida = [];
  for (const [k, g] of grupos) {
    // Coordenador só enxerga e unifica o próprio ambiente; o Super Admin (sem empresaId) vê todos.
    if (empresaId != null && Number(g.empresa_id) !== Number(empresaId)) continue;
    const variantes = [...g.variantes.values()];
    const cad = cadastrados.get(k) || [];
    const nomeCadastro = cad.length === 1 ? cad[0].nome : null;
    const divergeDoCadastro = nomeCadastro && variantes.some((v) => v.texto !== nomeCadastro);
    // Só um jeito de escrever e igual ao cadastro: nada a fazer. Duas contas iguais no cadastro sempre aparecem (precisa de atenção).
    if (variantes.length < 2 && !divergeDoCadastro && cad.length < 2) continue;
    const sugerido = nomeCadastro || limparEspacos(escolherMelhorVariante(variantes).texto);
    const opcoes = [...new Set([...(nomeCadastro ? [nomeCadastro] : []), ...variantes.map((v) => limparEspacos(v.texto))])];
    saida.push({
      id: k,
      empresa_id: g.empresa_id,
      empresa: g.empresa_id ? nomeEmpresa.get(g.empresa_id) || `Ambiente ${g.empresa_id}` : "Sem ambiente",
      chave: g.chave,
      variantes: variantes.sort((a, b) => b.total - a.total),
      cadastro: cad.map((c) => c.nome),
      cadastro_duplicado: cad.length > 1,
      sugerido,
      opcoes,
    });
  }
  saida.sort((a, b) => String(a.empresa).localeCompare(String(b.empresa), "pt-BR") || a.chave.localeCompare(b.chave, "pt-BR"));
  return { fontes: FONTES.map((f) => ({ id: f.id, rotulo: f.rotulo })), grupos: saida };
}

/**
 * decisoes: [{ id, canonico }] — `id` vem de analisar(); `canonico` precisa ser uma das opções do grupo
 * (nunca texto livre). Recalcula tudo no servidor, então uma tela desatualizada não grava nada errado.
 */
async function aplicar(decisoes, { empresaId = null } = {}) {
  if (!Array.isArray(decisoes) || !decisoes.length) {
    const e = new Error("Nenhum grupo escolhido."); e.status = 400; throw e;
  }
  const { grupos } = await analisar({ empresaId });
  const porId = new Map(grupos.map((g) => [g.id, g]));
  const plano = [];
  for (const d of decisoes) {
    const g = porId.get(String(d?.id));
    if (!g) { const e = new Error("Um dos grupos já foi unificado ou mudou. Atualize a tela e confira de novo."); e.status = 409; throw e; }
    const canonico = limparEspacos(d.canonico);
    if (!g.opcoes.includes(canonico)) { const e = new Error(`O nome "${canonico}" não é uma das opções deste grupo.`); e.status = 400; throw e; }
    plano.push({ g, canonico });
  }

  const conn = await pool.getConnection();
  const resumo = [];
  try {
    await conn.beginTransaction();
    for (const { g, canonico } of plano) {
      const hexes = g.variantes.map((v) => Buffer.from(v.texto, "utf8").toString("hex").toUpperCase());
      const linhas = {};
      for (const f of FONTES) {
        const [r] = await conn.query(f.atualizar, [canonico, g.empresa_id, hexes]);
        linhas[f.id] = r.affectedRows || 0;
      }
      resumo.push({ id: g.id, empresa: g.empresa, canonico, variantes: g.variantes.map((v) => v.texto), linhas });
    }
    await conn.commit();
  } catch (e) {
    try { await conn.rollback(); } catch { /* segue */ }
    throw e;
  } finally { conn.release(); }
  return { unificados: resumo.length, detalhe: resumo };
}

/**
 * Para gravações novas (turma criada/editada, planilha de participantes): se o texto digitado é o mesmo nome
 * de um supervisor cadastrado no ambiente (ignorando acento/maiúscula/espaços), grava a grafia do cadastro.
 * Se não há cadastro único que combine, só limpa os espaços — nunca bloqueia nem inventa nome.
 */
async function criarCanonizador(empresaId, db = pool) {
  const [rows] = await db.query("SELECT nome FROM usuarios WHERE perfil = 'supervisor' AND ativo = 1 AND empresa_id <=> ?", [empresaId ?? null]);
  const porChave = new Map();
  for (const r of rows) {
    const k = chaveNome(r.nome);
    porChave.set(k, porChave.has(k) ? null : r.nome); // duas contas com a mesma chave: ambíguo, não decide
  }
  return (texto) => {
    const limpo = limparEspacos(texto);
    if (!limpo) return limpo;
    return porChave.get(chaveNome(limpo)) || limpo;
  };
}

module.exports = { analisar, aplicar, criarCanonizador, FONTES };
