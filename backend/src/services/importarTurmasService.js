/**
 * importarTurmasService.js — Importação de turmas em lote (02/12/2026).
 *
 * Mesmo modelo da importação de participantes: planilha .xlsx com cabeçalho na LINHA 1, modelo para baixar com
 * aba de instruções, "Conferir antes" (lê tudo e mostra o que vai acontecer, sem gravar) e só então "Importar".
 *
 * Cada linha vira uma turma pelo MESMO caminho do formulário "Nova turma": os dados passam por
 * sanitizarEscritaTreinamento (modalidade, horário, sala do ambiente, conflito de sala, supervisor do cadastro,
 * subtipo do ambiente...) e depois pelo cronograma automático. Nada aqui contorna uma regra da tela.
 *
 * Sempre dentro de UM ambiente (empresaId): clientes, instrutores, salas e subtipos são os do ambiente.
 */
const XLSX = require("xlsx");
const pool = require("../lib/db");
const { chaveNome, limparEspacos } = require("../lib/nomesPessoas");
const { normalizarModalidade } = require("../lib/modalidade");
const { listarSubtipos } = require("../lib/subtipos");
const SalaAmbiente = require("./salaAmbienteService");

const MAX_LINHAS = 300;
const MAX_ADICIONAIS = 10;

// chave = nome interno; titulo = cabeçalho do modelo; obrigatoria = precisa estar preenchida; alias = outros jeitos de escrever o cabeçalho.
const COLUNAS = [
  { chave: "tema", titulo: "Turma *", obrigatoria: true, largura: 34, alias: ["tema", "nome_da_turma", "nome", "treinamento"] },
  { chave: "cliente", titulo: "Cliente *", obrigatoria: true, largura: 24, alias: ["operacao"] },
  { chave: "instrutor", titulo: "Instrutor *", obrigatoria: true, largura: 24, alias: ["instrutor_principal"] },
  { chave: "data_inicio", titulo: "Data início *", obrigatoria: true, largura: 14, alias: ["inicio", "data_de_inicio", "dt_inicio"] },
  { chave: "data_fim", titulo: "Data fim *", obrigatoria: true, largura: 14, alias: ["fim", "data_de_fim", "termino", "data_termino", "dt_fim"] },
  { chave: "modalidade", titulo: "Modalidade *", obrigatoria: true, largura: 14, alias: [] },
  { chave: "supervisor", titulo: "Supervisor", largura: 24, alias: [] },
  { chave: "publico", titulo: "Público", largura: 24, alias: ["publico_alvo"] },
  { chave: "carga_horaria", titulo: "Carga horária (h)", largura: 16, alias: ["ch", "carga_horaria_h", "horas"] },
  { chave: "participantes", titulo: "Participantes previstos", largura: 14, alias: ["previstos", "participantes_previstos", "qtd_participantes"] },
  { chave: "status", titulo: "Status", largura: 16, alias: [] },
  { chave: "hora_inicio", titulo: "Hora início", largura: 12, alias: ["horario_inicio", "hora_de_inicio"] },
  { chave: "hora_fim", titulo: "Hora fim", largura: 12, alias: ["horario_fim", "hora_de_fim", "hora_termino"] },
  { chave: "sala", titulo: "Sala", largura: 22, alias: [] },
  { chave: "outro_local", titulo: "Outro local", largura: 24, alias: ["local", "sala_outro_local"] },
  { chave: "subtipo", titulo: "Subtipo", largura: 28, alias: ["subdivisao", "subtipo_subdivisao"] },
  { chave: "instrutores_adicionais", titulo: "Instrutores adicionais", largura: 34, alias: ["adicionais", "co_instrutores", "tbt"] },
  { chave: "descricao", titulo: "Descrição", largura: 36, alias: ["observacoes", "observacao"] },
];

const STATUS_VALIDOS = {
  planejado: "planejado", planejada: "planejado",
  "em andamento": "em_andamento", em_andamento: "em_andamento",
  concluido: "concluido", concluida: "concluido",
  cancelada: "cancelada", cancelado: "cancelada",
};
const ROTULO_STATUS = { planejado: "Planejada", em_andamento: "Em andamento", concluido: "Concluída", cancelada: "Cancelada" };

function chaveCabecalho(valor) {
  return chaveNome(valor).replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
}

const MAPA_CABECALHO = (() => {
  const mapa = new Map();
  for (const c of COLUNAS) {
    mapa.set(chaveCabecalho(c.titulo), c.chave);
    mapa.set(c.chave, c.chave);
    for (const a of c.alias) mapa.set(chaveCabecalho(a), c.chave);
  }
  return mapa;
})();

const dois = (n) => String(n).padStart(2, "0");

/** Data da célula -> "AAAA-MM-DD" | "" (vazio) | null (inválida). Aceita data do Excel, DD/MM/AAAA e AAAA-MM-DD. */
function lerData(valor) {
  if (valor === null || valor === undefined || String(valor).trim() === "") return "";
  if (typeof valor === "number") {
    const d = XLSX.SSF.parse_date_code(valor);
    return d && d.y >= 2000 && d.y <= 2100 ? `${d.y}-${dois(d.m)}-${dois(d.d)}` : null;
  }
  const texto = String(valor).trim();
  let m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(texto);
  let y, mo, d;
  if (m) { d = Number(m[1]); mo = Number(m[2]); y = Number(m[3]); }
  else if ((m = /^(\d{4})-(\d{2})-(\d{2})/.exec(texto))) { y = Number(m[1]); mo = Number(m[2]); d = Number(m[3]); }
  else return null;
  const teste = new Date(Date.UTC(y, mo - 1, d));
  if (teste.getUTCFullYear() !== y || teste.getUTCMonth() !== mo - 1 || teste.getUTCDate() !== d) return null;
  return `${y}-${dois(mo)}-${dois(d)}`;
}

/** Hora da célula -> "HH:MM" | "" | null. Aceita hora do Excel (fração do dia), "8:00", "08:00", "8h", "8h30". */
function lerHora(valor) {
  if (valor === null || valor === undefined || String(valor).trim() === "") return "";
  if (typeof valor === "number") {
    if (valor < 0 || valor >= 1) return null;
    const minutos = Math.round(valor * 24 * 60);
    return `${dois(Math.floor(minutos / 60) % 24)}:${dois(minutos % 60)}`;
  }
  const m = /^(\d{1,2})(?::|h)(\d{2})?(?::\d{2})?$/i.exec(String(valor).trim());
  if (!m) return null;
  const h = Number(m[1]); const mi = m[2] ? Number(m[2]) : 0;
  return h <= 23 && mi <= 59 ? `${dois(h)}:${dois(mi)}` : null;
}

/** Lê o buffer .xlsx e devolve { linhas: [{ numero, valores }], cabecalhosFaltando: [], desconhecidos: [] }. */
function lerPlanilha(buffer) {
  const wb = XLSX.read(buffer, { type: "buffer" });
  const aba = wb.Sheets[wb.SheetNames[0]];
  if (!aba) return { linhas: [], cabecalhosFaltando: [], desconhecidos: [] };
  const matriz = XLSX.utils.sheet_to_json(aba, { header: 1, defval: "", raw: true, blankrows: false });
  if (!matriz.length) return { linhas: [], cabecalhosFaltando: [], desconhecidos: [] };

  const cabecalho = matriz[0].map((c) => MAPA_CABECALHO.get(chaveCabecalho(c)) || null);
  const desconhecidos = matriz[0].filter((c, i) => String(c).trim() && !cabecalho[i]).map((c) => String(c).trim());
  const presentes = new Set(cabecalho.filter(Boolean));
  const cabecalhosFaltando = COLUNAS.filter((c) => c.obrigatoria && !presentes.has(c.chave)).map((c) => c.titulo.replace(" *", ""));

  const linhas = [];
  for (let i = 1; i < matriz.length; i += 1) {
    const valores = {};
    let algum = false;
    cabecalho.forEach((chave, idx) => {
      if (!chave) return;
      const v = matriz[i][idx];
      valores[chave] = typeof v === "string" ? limparEspacos(v) : v;
      if (String(valores[chave] ?? "").trim() !== "") algum = true;
    });
    if (!algum) continue;
    // Linhas de exemplo do modelo ("(Exemplo) ...") são ignoradas.
    if (/^\(exemplo\)/i.test(String(valores.tema || "").trim())) continue;
    linhas.push({ numero: i + 1, valores });
  }
  return { linhas, cabecalhosFaltando, desconhecidos };
}

/** Tudo que a validação precisa saber do ambiente, lido uma vez só. */
async function carregarContexto(empresaId) {
  const [clientes] = await pool.query(
    "SELECT nome FROM clientes WHERE empresa_id = ? AND (origem IS NULL OR origem <> 'rs') ORDER BY nome",
    [empresaId]
  ).catch(async () => pool.query("SELECT nome FROM clientes WHERE empresa_id = ? ORDER BY nome", [empresaId]));
  const [instrutores] = await pool.query(
    "SELECT nome, ativo FROM usuarios WHERE empresa_id = ? AND LOWER(TRIM(perfil)) = 'instrutor' ORDER BY ativo DESC, nome",
    [empresaId]
  );
  const [supervisores] = await pool.query(
    "SELECT nome FROM usuarios WHERE empresa_id = ? AND LOWER(TRIM(perfil)) = 'supervisor' AND ativo = 1 ORDER BY nome",
    [empresaId]
  );
  const idsSalas = await SalaAmbiente.idsDoAmbiente(empresaId);
  let salas = [];
  try {
    const [rows] = await pool.query("SELECT id, nome FROM salas WHERE ativo = 1 ORDER BY nome");
    salas = idsSalas === null ? rows : rows.filter((s) => idsSalas.has(Number(s.id)));
  } catch (_) { salas = []; }
  const subtipos = (await listarSubtipos({ empresaId })).map((s) => s.nome);
  const [existentes] = await pool.query(
    "SELECT tema, cliente, COALESCE(data_inicio, data) AS inicio FROM treinamentos WHERE empresa_id = ?",
    [empresaId]
  );
  const porChave = (lista, campo = "nome") => {
    const m = new Map();
    for (const r of lista) { const k = chaveNome(r[campo]); if (k && !m.has(k)) m.set(k, r); }
    return m;
  };
  const dataISO = (d) => {
    if (!d) return "";
    if (typeof d === "string") return d.slice(0, 10);
    return `${d.getFullYear()}-${dois(d.getMonth() + 1)}-${dois(d.getDate())}`;
  };
  return {
    clientes: porChave(clientes),
    instrutores: porChave(instrutores),
    supervisores: supervisores.map((s) => s.nome),
    salas: porChave(salas),
    subtipos: porChave(subtipos.map((nome) => ({ nome }))),
    jaExistem: new Set(existentes.map((t) => `${chaveNome(t.tema)}|${chaveNome(t.cliente)}|${dataISO(t.inicio)}`)),
    listas: {
      clientes: clientes.map((c) => c.nome),
      instrutores: instrutores.filter((i) => i.ativo).map((i) => i.nome),
      supervisores: supervisores.map((s) => s.nome),
      salas: salas.map((s) => s.nome),
      subtipos,
    },
  };
}

const intervalosSeCruzam = (aIni, aFim, bIni, bFim) => aIni <= bFim && bIni <= aFim;

/**
 * Valida as linhas. `sanitizar(dados, req, ctx)` é o sanitizarEscritaTreinamento do portal (injetado para
 * o importador passar exatamente pelas mesmas regras do formulário).
 * Devolve [{ numero, situacao: "pronta"|"erro"|"repetida", erros[], avisos[], resumo, dados, adicionais }].
 */
async function validarLinhas(linhas, { empresaId, req, sanitizar, contexto = null }) {
  const ctx = contexto || (await carregarContexto(empresaId));
  const resultados = [];
  const vistas = new Set();
  const reservasDaPlanilha = []; // para detectar duas linhas disputando a mesma sala

  for (const { numero, valores: v } of linhas) {
    const erros = [];
    const avisos = [];
    const texto = (k) => limparEspacos(v[k] === undefined || v[k] === null ? "" : v[k]);

    const tema = texto("tema");
    if (!tema) erros.push("Informe o nome da turma.");
    else if (tema.length > 255) erros.push("Nome da turma muito longo (máximo 255 letras).");

    // Cliente: precisa existir no ambiente (a grafia gravada é a do cadastro).
    let cliente = "";
    if (!texto("cliente")) erros.push("Informe o cliente.");
    else {
      const c = ctx.clientes.get(chaveNome(texto("cliente")));
      if (!c) erros.push(`Cliente "${texto("cliente")}" não está cadastrado neste ambiente.`);
      else cliente = c.nome;
    }

    // Instrutor principal: instrutor cadastrado e ativo no ambiente.
    let instrutor = "";
    if (!texto("instrutor")) erros.push("Informe o instrutor.");
    else {
      const i = ctx.instrutores.get(chaveNome(texto("instrutor")));
      if (!i) erros.push(`Instrutor "${texto("instrutor")}" não está cadastrado neste ambiente.`);
      else if (!i.ativo) erros.push(`O instrutor "${i.nome}" está inativo.`);
      else instrutor = i.nome;
    }

    // Datas
    const dataInicio = lerData(v.data_inicio);
    const dataFim = lerData(v.data_fim);
    if (dataInicio === "") erros.push("Informe a data de início.");
    else if (dataInicio === null) erros.push(`Data de início inválida ("${texto("data_inicio")}"). Use DD/MM/AAAA.`);
    if (dataFim === "") erros.push("Informe a data de fim.");
    else if (dataFim === null) erros.push(`Data de fim inválida ("${texto("data_fim")}"). Use DD/MM/AAAA.`);
    if (dataInicio && dataFim && dataFim < dataInicio) erros.push("A data de fim não pode ser antes da data de início.");

    // Modalidade
    const modalidade = normalizarModalidade(chaveNome(texto("modalidade")));
    if (!texto("modalidade")) erros.push("Informe a modalidade (Online ou Presencial).");
    else if (!modalidade) erros.push(`Modalidade "${texto("modalidade")}" inválida — use Online ou Presencial.`);

    // Horário: os dois ou nenhum; fim depois do início
    const horaInicio = lerHora(v.hora_inicio);
    const horaFim = lerHora(v.hora_fim);
    if (horaInicio === null) erros.push(`Hora de início inválida ("${texto("hora_inicio")}"). Use HH:MM.`);
    if (horaFim === null) erros.push(`Hora de fim inválida ("${texto("hora_fim")}"). Use HH:MM.`);
    if (horaInicio !== null && horaFim !== null) {
      if ((horaInicio && !horaFim) || (!horaInicio && horaFim)) erros.push("Preencha hora de início e hora de fim, ou deixe as duas em branco.");
      else if (horaInicio && horaFim && horaFim <= horaInicio) erros.push("A hora de fim precisa ser depois da hora de início.");
    }

    // Supervisor (texto livre; o sanitizador troca pela grafia do cadastro). Avisa se não achar.
    const supervisor = texto("supervisor");
    if (supervisor && !ctx.supervisores.some((s) => chaveNome(s) === chaveNome(supervisor))) {
      avisos.push(`Supervisor "${supervisor}" não está no cadastro de usuários; será gravado como digitado.`);
    }

    // Carga horária e participantes
    let cargaHoraria = "";
    if (texto("carga_horaria")) {
      const n = Number(String(v.carga_horaria).replace(",", ".").replace(/[^\d.]/g, ""));
      if (!Number.isFinite(n) || n <= 0 || !/\d/.test(String(v.carga_horaria))) erros.push(`Carga horária inválida ("${texto("carga_horaria")}") — use só números (ex.: 8 ou 1,5).`);
      else cargaHoraria = n;
    }
    let participantes = 0;
    if (texto("participantes")) {
      const n = Number(String(v.participantes).replace(",", "."));
      if (!Number.isInteger(n) || n < 0 || n > 100000) erros.push(`Participantes previstos inválido ("${texto("participantes")}") — use um número inteiro.`);
      else participantes = n;
    }

    // Status
    let status = "planejado";
    if (texto("status")) {
      status = STATUS_VALIDOS[chaveNome(texto("status"))];
      if (!status) { erros.push(`Status "${texto("status")}" inválido — use Planejada, Em andamento, Concluída ou Cancelada.`); status = "planejado"; }
    }

    // Subtipo: precisa estar no catálogo do ambiente (o sanitizador descartaria em silêncio, aqui avisamos).
    let subtipo = "";
    if (texto("subtipo")) {
      const s = ctx.subtipos.get(chaveNome(texto("subtipo")));
      if (!s) erros.push(`Subtipo "${texto("subtipo")}" não existe no catálogo deste ambiente.`);
      else subtipo = s.nome;
    }

    // Sala: só presencial; precisa estar habilitada no ambiente. "Outro local" é texto livre.
    let salaId = null;
    let outroLocal = "";
    if (modalidade === "online") {
      if (texto("sala") || texto("outro_local")) avisos.push("Turma online não usa sala: a sala/local informados foram ignorados.");
    } else {
      if (texto("sala")) {
        const s = ctx.salas.get(chaveNome(texto("sala")));
        if (!s) erros.push(`Sala "${texto("sala")}" não existe ou não está habilitada neste ambiente.`);
        else salaId = Number(s.id);
      }
      if (texto("outro_local")) {
        if (salaId) avisos.push("Informou sala e outro local: o outro local foi ignorado.");
        else outroLocal = texto("outro_local").slice(0, 150);
      }
    }

    // Instrutores adicionais (TBT): separados por ; ou vírgula ou quebra de linha
    const adicionais = [];
    if (texto("instrutores_adicionais")) {
      const vistosAd = new Set([chaveNome(instrutor || texto("instrutor"))]);
      for (const bruto of String(v.instrutores_adicionais).split(/[;\n]+|,(?!\s*$)/)) {
        const nome = limparEspacos(bruto);
        if (!nome || vistosAd.has(chaveNome(nome))) continue;
        vistosAd.add(chaveNome(nome));
        const i = ctx.instrutores.get(chaveNome(nome));
        if (!i) erros.push(`Instrutor adicional "${nome}" não está cadastrado neste ambiente.`);
        else if (!i.ativo) erros.push(`O instrutor adicional "${i.nome}" está inativo.`);
        else adicionais.push(i.nome);
      }
      if (adicionais.length > MAX_ADICIONAIS) erros.push(`No máximo ${MAX_ADICIONAIS} instrutores adicionais por turma.`);
    }

    // Duplicidade: mesma turma (nome + cliente + início) já existente ou repetida na planilha
    let repetida = false;
    if (tema && cliente && dataInicio) {
      const chaveDup = `${chaveNome(tema)}|${chaveNome(cliente)}|${dataInicio}`;
      if (ctx.jaExistem.has(chaveDup)) { repetida = true; avisos.push("Já existe uma turma com este nome, cliente e data de início. Esta linha não será importada."); }
      else if (vistas.has(chaveDup)) { repetida = true; avisos.push("Linha repetida na planilha (mesmo nome, cliente e data de início). Será importada só a primeira."); }
      vistas.add(chaveDup);
    }

    const dados = {
      tema, cliente, instrutor, supervisor, publico: texto("publico"),
      carga_horaria: cargaHoraria === "" ? "" : String(cargaHoraria),
      participantes, participantes_previstos: participantes, status,
      data_inicio: dataInicio || null, data_fim: dataFim || null, data: dataInicio || null,
      descricao: [modalidade ? `[modalidade:${modalidade}]` : "", texto("descricao")].filter(Boolean).join(" ").trim(),
      modalidade: modalidade || "",
      hora_inicio: horaInicio || null, hora_fim: horaFim || null,
      sala_id: salaId, sala_outro_local: outroLocal || null,
      subtipo: subtipo || null,
    };

    // Duas linhas da própria planilha disputando a mesma sala no mesmo horário
    if (!erros.length && !repetida && salaId && dataInicio && dataFim && horaInicio && horaFim) {
      const choque = reservasDaPlanilha.find((r) => r.salaId === salaId && intervalosSeCruzam(r.ini, r.fim, dataInicio, dataFim) && intervalosSeCruzam(r.hi, r.hf, horaInicio, horaFim));
      if (choque) erros.push(`A sala já está reservada na linha ${choque.numero} desta planilha no mesmo horário.`);
      else reservasDaPlanilha.push({ numero, salaId, ini: dataInicio, fim: dataFim, hi: horaInicio, hf: horaFim });
    }

    // Regras do portal (as mesmas do formulário): sala do ambiente, conflito de sala já reservada, horário...
    let dadosFinais = dados;
    if (!erros.length && !repetida && sanitizar) {
      try {
        dadosFinais = (await sanitizar({ ...dados }, req, { operation: "create", antes: null })) || dados;
      } catch (e) {
        erros.push(e.message || "Dados inválidos.");
      }
    }

    resultados.push({
      numero,
      situacao: erros.length ? "erro" : repetida ? "repetida" : "pronta",
      erros, avisos,
      resumo: {
        tema, cliente, instrutor, data_inicio: dataInicio || "", data_fim: dataFim || "", modalidade,
        status: ROTULO_STATUS[status], sala: texto("sala") || outroLocal || "", subtipo, adicionais,
      },
      dados: dadosFinais,
      adicionais,
    });
  }
  return resultados;
}

module.exports = { COLUNAS, MAX_LINHAS, lerPlanilha, validarLinhas, carregarContexto, lerData, lerHora, ROTULO_STATUS };
