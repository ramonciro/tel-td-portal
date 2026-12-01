"use client";

import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import PortalShell from "../../components/PortalShell";
import CadastroInstrutores from "../../components/CadastroInstrutores";
import PageHero    from "../../components/PageHero";
import StatCard    from "../../components/StatCard";
import { BarraHorizontal, GraficoBarraAgrupada, Donut, Funil, CORES } from "../../components/Charts";
import { apiFetch, apiDownload, foiCancelada } from "../../services/api";
import { colors } from "../../lib/theme";

function fmt(n) { return new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 1 }).format(Number(n || 0)); }
function fmtPct(n) { return n == null ? "—" : `${fmt(n)}%`; }

// Cor por faixa de aderência — mesma lógica de "saúde por cliente/instrutor"
// já usada no Dashboard (verde ≥90%, amarelo ≥75%, vermelho abaixo disso).
function corPorAderencia(pct) {
  const n = Number(pct || 0);
  if (n >= 90) return colors.success;
  if (n >= 75) return colors.warning;
  return colors.danger;
}

// Cor por faixa de ocupação — mesmos limiares de statusOcupacao() no backend
// (capacidadeResolver.js): <40 ociosa, ≤100 saudável, ≤120 atenção, senão
// sobrecarga. Só se aplica a quem TEM meta cadastrada (ver tem_meta abaixo) —
// sem meta não existe "faixa", é só volume.
function corPorOcupacao(pct) {
  const n = Number(pct);
  if (!Number.isFinite(n)) return colors.neutral;
  if (n < 40) return colors.neutral;
  if (n <= 100) return colors.success;
  if (n <= 120) return colors.warning;
  return colors.danger;
}

const STATUS_LABEL = {
  ocioso: "Ociosa",
  saudavel: "Saudável",
  atencao: "Atenção",
  sobrecarga: "Sobrecarga",
  sem_capacidade: "Sem meta cadastrada",
};

// "1" foi acrescentado a pedido do Ramon (16/09/2026): as tabelas "Capacity
// x consumido" e "Ranking" só tinham janelas de 90 dias pra cima, sem opção
// de ver só o mês corrente — o que dificultava separar "baixo no acumulado"
// de "baixo neste mês específico".
const MESES_OPCOES = [1, 3, 6, 12];

// Next.js exige que useSearchParams() fique dentro de um <Suspense> em rota
// client component — mesmo padrão já usado em /treinamentos (deep-link de
// ?aba=instrutor vindo do resumo executivo do Dashboard, item 5 da visão de
// universidade corporativa).
export default function CapacidadePage() {
  return (
    <Suspense fallback={null}>
      <CapacidadePageInner />
    </Suspense>
  );
}

function CapacidadePageInner() {
  const searchParams = useSearchParams();
  const [operacoes, setOperacoes] = useState([]);
  const [operacaoFiltro, setOperacaoFiltro] = useState("");
  const [mesesFiltro, setMesesFiltro] = useState(3);
  const [painel, setPainel] = useState(null);
  const [capacity, setCapacity] = useState(null);
  const [ranking, setRanking] = useState([]);
  const [distribuicao, setDistribuicao] = useState(null);
  const [porCliente, setPorCliente] = useState(null);
  const [temas, setTemas] = useState([]);
  const [alertas, setAlertas] = useState(null);
  const [loading, setLoading] = useState(true);
  // O10: trocar o filtro rápido cancela a consulta anterior; só a última resposta chega à tela.
  const ctrlCarregar = useRef(null);
  const ctrlScorecard = useRef(null);
  useEffect(() => () => { ctrlCarregar.current?.abort(); ctrlScorecard.current?.abort(); }, []);
  const [erro, setErro] = useState("");

  // ── Configuração (regra automática + overrides manuais) ──
  const [configAberta,   setConfigAberta]   = useState(false);
  const [instrutores,    setInstrutores]    = useState([]);
  const [regra,          setRegra]          = useState(null);
  const [regraForm,      setRegraForm]      = useState({ horas_dia_padrao: "", dias_mes_padrao: "" });
  const [regraSalvando,  setRegraSalvando]  = useState(false);
  const [regraMsg,       setRegraMsg]       = useState({ tipo: "", texto: "" });

  const [overrides,      setOverrides]      = useState([]);
  const anoAtual = new Date().getFullYear();
  const [overrideForm,   setOverrideForm]   = useState({
    instrutor: "", ano: String(anoAtual), mes: "", horas_capacidade: "", observacoes: "",
  });
  const [overrideSalvando, setOverrideSalvando] = useState(false);
  const [overrideMsg,      setOverrideMsg]      = useState({ tipo: "", texto: "" });

  // ── Aba "Scorecard por instrutor" (CH + frequência + avaliação + NPS) ──
  // ?aba=instrutor abre direto nessa aba — usado pelo link do resumo
  // executivo "Desempenho dos instrutores" no Dashboard.
  const [aba, setAba] = useState(() => (searchParams.get("aba") === "instrutor" ? "instrutor" : searchParams.get("aba") === "cadastro" ? "cadastro" : "time")); // "time" | "instrutor" | "cadastro"
  const [scInstrutoresOpcoes, setScInstrutoresOpcoes] = useState([]);
  const [scPeriodoTipo, setScPeriodoTipo] = useState("mensal"); // "mensal" | "trimestral"
  const hoje = new Date();
  const [scAno,       setScAno]       = useState(String(hoje.getFullYear()));
  const [scMes,       setScMes]       = useState(String(hoje.getMonth() + 1));
  const [scTrimestre, setScTrimestre] = useState(String(Math.floor(hoje.getMonth() / 3) + 1));
  const [scInstrutor, setScInstrutor] = useState("");
  const [scDados,     setScDados]     = useState(null);
  const [scLoading,   setScLoading]   = useState(false);
  const [scErro,      setScErro]      = useState("");
  const [scExportando, setScExportando] = useState(false);

  useEffect(() => { apiFetch("/capacidade/operacoes").then((r) => setOperacoes(r?.operacoes || [])).catch(() => {}); }, []);
  useEffect(() => { carregar(); }, [operacaoFiltro, mesesFiltro]);
  useEffect(() => { if (configAberta) carregarConfig(); }, [configAberta]);

  // Lazy: só busca a lista de instrutores e o scorecard quando a aba é aberta
  // pela primeira vez — não tem sentido carregar isso pra quem só usa a
  // visão do time.
  useEffect(() => {
    if (aba !== "instrutor") return;
    if (!scInstrutoresOpcoes.length) {
      apiFetch("/capacidade/instrutores").then((r) => setScInstrutoresOpcoes(r?.instrutores || [])).catch(() => {});
    }
    carregarScorecard();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [aba, scPeriodoTipo, scAno, scMes, scTrimestre, scInstrutor]);

  function scQueryString() {
    const params = new URLSearchParams();
    params.set("periodo", scPeriodoTipo);
    params.set("ano", scAno);
    if (scPeriodoTipo === "trimestral") params.set("trimestre", scTrimestre);
    else params.set("mes", scMes);
    if (scInstrutor) params.set("instrutor", scInstrutor);
    return params.toString();
  }

  async function carregarScorecard() {
    ctrlScorecard.current?.abort();
    const ctrl = new AbortController();
    ctrlScorecard.current = ctrl;
    try {
      setScLoading(true); setScErro("");
      const r = await apiFetch(`/desempenho-instrutor?${scQueryString()}`, { signal: ctrl.signal });
      if (ctrl.signal.aborted) return;
      setScDados(r);
    } catch (e) {
      if (foiCancelada(e) || ctrl.signal.aborted) return;
      setScErro(e.message || "Erro ao carregar desempenho por instrutor.");
    } finally { if (ctrlScorecard.current === ctrl) setScLoading(false); }
  }

  async function exportarScorecard() {
    try {
      setScExportando(true);
      await apiDownload(`/desempenho-instrutor/exportar?${scQueryString()}`, "desempenho-instrutor.xlsx");
    } catch (e) {
      setScErro(e.message || "Erro ao exportar.");
    } finally { setScExportando(false); }
  }

  async function carregar() {
    ctrlCarregar.current?.abort();
    const ctrl = new AbortController();
    ctrlCarregar.current = ctrl;
    const opt = { signal: ctrl.signal };
    try {
      setLoading(true); setErro("");
      const params = new URLSearchParams();
      if (operacaoFiltro) params.set("cliente", operacaoFiltro);
      if (mesesFiltro) params.set("meses", mesesFiltro);
      const qs = params.toString() ? `?${params.toString()}` : "";

      const qsDist = mesesFiltro ? `?meses=${mesesFiltro}` : "";
      const qsTema = operacaoFiltro ? `?cliente=${encodeURIComponent(operacaoFiltro)}` : "";

      const [p, c, r, t, a] = await Promise.all([
        apiFetch(`/capacidade/painel${qs}`, opt),
        apiFetch(`/capacidade/capacity-consumido${qs}`, opt),
        apiFetch(`/capacidade/ranking${qs}`, opt),
        apiFetch(`/capacidade/aderencia-por-tema${qsTema}`, opt),
        apiFetch("/capacidade/alertas", opt),
      ]);
      // distribuição por operação e capacidade por cliente não recebem o
      // filtro de operação — são justamente as visões que cruzam todos os
      // clientes lado a lado.
      const d = await apiFetch(`/capacidade/distribuicao-por-operacao${qsDist}`, opt);
      const pc = await apiFetch(`/capacidade/por-cliente${qsDist}`, opt);
      if (ctrl.signal.aborted) return;
      setPainel(p); setCapacity(c); setRanking(r?.itens || []);
      setDistribuicao(d); setTemas(t?.itens || []); setAlertas(a);
      setPorCliente(pc);
    } catch (e) {
      if (foiCancelada(e) || ctrl.signal.aborted) return;
      setErro(
        e.message?.includes("404") || e.message?.includes("Erro 404")
          ? "Essas rotas ainda não existem no backend que está no ar — é preciso publicar o backend atualizado (deste pacote) antes desta tela funcionar."
          : e.message || "Erro ao carregar indicadores de capacidade."
      );
    } finally { if (ctrlCarregar.current === ctrl) setLoading(false); }
  }

  async function carregarConfig() {
    try {
      const [instrData, regraData, overridesData] = await Promise.all([
        apiFetch("/capacidade/instrutores").catch(() => ({ instrutores: [] })),
        apiFetch("/capacidade/regra").catch(() => null),
        apiFetch("/capacidade/overrides").catch(() => ({ itens: [] })),
      ]);
      setInstrutores(instrData?.instrutores || []);
      if (regraData?.regra) {
        setRegra(regraData.regra);
        setRegraForm({
          horas_dia_padrao: String(regraData.regra.horas_dia_padrao ?? ""),
          dias_mes_padrao: String(regraData.regra.dias_mes_padrao ?? ""),
        });
      }
      setOverrides(overridesData?.itens || []);
    } catch (_) { /* painel de config é auxiliar — falha aqui não deve travar a tela principal */ }
  }

  async function salvarRegra() {
    try {
      setRegraSalvando(true); setRegraMsg({ tipo: "", texto: "" });
      if (regraForm.horas_dia_padrao === "" || regraForm.dias_mes_padrao === "") {
        setRegraMsg({ tipo: "erro", texto: "Informe horas por dia e dias trabalhados no mês." });
        return;
      }
      await apiFetch("/capacidade/regra", {
        method: "PUT",
        body: JSON.stringify({
          horas_dia_padrao: Number(regraForm.horas_dia_padrao),
          dias_mes_padrao: Number(regraForm.dias_mes_padrao),
        }),
      });
      setRegraMsg({ tipo: "ok", texto: "Regra padrão atualizada." });
      await carregarConfig();
      await carregar();
    } catch (e) {
      setRegraMsg({ tipo: "erro", texto: e.message || "Erro ao salvar regra." });
    } finally { setRegraSalvando(false); }
  }

  async function salvarOverride() {
    try {
      setOverrideSalvando(true); setOverrideMsg({ tipo: "", texto: "" });
      const { instrutor, ano, mes, horas_capacidade, observacoes } = overrideForm;
      if (!instrutor || !ano || !mes) {
        setOverrideMsg({ tipo: "erro", texto: "Selecione instrutor, ano e mês." });
        return;
      }
      await apiFetch("/capacidade/overrides", {
        method: "POST",
        body: JSON.stringify({
          instrutor, ano: Number(ano), mes: Number(mes),
          horas_capacidade: Number(horas_capacidade || 0),
          observacoes: observacoes || null,
        }),
      });
      setOverrideMsg({ tipo: "ok", texto: "Capacidade do instrutor salva." });
      setOverrideForm({ instrutor: "", ano: String(anoAtual), mes: "", horas_capacidade: "", observacoes: "" });
      await carregarConfig();
      await carregar();
    } catch (e) {
      setOverrideMsg({ tipo: "erro", texto: e.message || "Erro ao salvar override." });
    } finally { setOverrideSalvando(false); }
  }

  async function excluirOverride(id) {
    if (!window.confirm("Remover este ajuste manual? O instrutor volta a usar a regra automática nesse mês.")) return;
    try {
      await apiFetch(`/capacidade/overrides/${id}`, { method: "DELETE" });
      await carregarConfig();
      await carregar();
    } catch (e) { setOverrideMsg({ tipo: "erro", texto: e.message || "Erro ao remover." }); }
  }

  const ind = painel?.indicadores || {};
  const janela = mesesFiltro === 1 ? "mês atual" : mesesFiltro === 3 ? "90 dias" : `${mesesFiltro} meses`;

  const rankingComMedalha = useMemo(() => {
    const medalhas = ["🥇", "🥈", "🥉"];
    return ranking.map((r) => ({ ...r, medalha: medalhas[r.posicao - 1] || "▫️" }));
  }, [ranking]);

  // Decisão de 29/09/2026: capacity.itens vem misturado (com e sem meta) —
  // separado aqui pra virar dois gráficos distintos em vez de uma tabela só,
  // já que "% de ocupação" e "horas em sala" não são comparáveis na mesma
  // barra (um tem teto, o outro não).
  const capacityComMeta = useMemo(() => (capacity?.itens || []).filter((r) => r.tem_meta), [capacity]);
  const capacitySemMeta = useMemo(() => (capacity?.itens || []).filter((r) => !r.tem_meta && r.total_90d > 0), [capacity]);

  // Cascata de entrada — replay a cada recarregamento (troca de filtro),
  // mesmo padrão de /inicio, /rs, /dashboard e /indicadores.
  const [revelado, setRevelado] = useState(false);
  useEffect(() => {
    setRevelado(false);
    if (loading) return;
    const id = requestAnimationFrame(() => setRevelado(true));
    return () => cancelAnimationFrame(id);
  }, [loading, painel]);

  // Distribuição por operação como fatias de donut — cores categóricas em
  // ordem fixa (ver dataviz), dobrando o excedente além de 6 em "Outras"
  // pra não virar um arco-íris ilegível quando há muitos clientes.
  const distribuicaoFatias = useMemo(() => {
    const itens = distribuicao?.itens || [];
    const principais = itens.slice(0, 6).map((c, i) => ({ label: c.operacao, valor: Number(c.horas || 0), cor: CORES[i % CORES.length] }));
    const resto = itens.slice(6).reduce((s, c) => s + Number(c.horas || 0), 0);
    return resto > 0 ? [...principais, { label: "Outras", valor: resto, cor: colors.neutral }] : principais;
  }, [distribuicao]);

  // Capacidade × CH realizada por mês (painel.por_mes já vem no formato
  // "AAAA-MM" que o GraficoBarraAgrupada espera para extrair o rótulo).
  // Revisão de 29/09/2026 (feedback do Ramon): era um gráfico de linha, que
  // sugeria uma trajetória contínua entre meses que não existe — cada mês é
  // uma comparação discreta entre meta e realizado. Trocado por barras
  // agrupadas, e os meses sem ninguém com meta cadastrada (instrutores_com_meta
  // === 0) não desenham mais um "zero" ao lado dos meses com dado real — isso
  // fazia a meta parecer ter saído de zero e disparado. Ver `semMetaCadastrada`.
  //
  // Segunda revisão, mesmo dia (novo feedback do Ramon, depois de ver a
  // primeira versão no ar): o gráfico comparava só quem tem meta cadastrada
  // (2 de 17 instrutores, 12% do time) — então "realizado" no gráfico dava
  // ~1h, muito longe das 756,92h que "CH efetiva realizada" mostra lá em
  // cima, e ele não fazia sentido de bater um número com o outro. A causa:
  // o gráfico e os cards de topo usavam POPULAÇÕES diferentes por padrão.
  // Fix: o gráfico agora abre em "Time todo" (hc_programado × hc_realizado,
  // exatamente a mesma fonte/filtro da "Aderência ao cronograma" acima —
  // os dois batem por construção), com "Só quem tem meta cadastrada" como
  // opção alternativa (o comportamento da primeira versão, preservado).
  const [escopoGrafico, setEscopoGrafico] = useState("time"); // "time" | "meta"
  const tendenciaCapacidade = painel?.por_mes || [];
  const semMetaCadastrada = (d) => Number(d?.instrutores_com_meta || 0) === 0;
  const hcRealizadoSemMetaPeriodo = (painel?.por_mes || []).reduce((s, m) => s + (m.hc_realizado_sem_meta || 0), 0);
  const gruposGraficoTime = [
    { key: "hc_programado", label: "CH programada", cor: colors.neutral, sufixo: "h" },
    { key: "hc_realizado", label: "CH realizada", cor: colors.success, sufixo: "h" },
  ];
  const gruposGraficoMeta = [
    { key: "capacidade_nominal", label: "Meta cadastrada", cor: colors.neutral, sufixo: "h" },
    { key: "hc_realizado_com_meta", label: "Realizada (com meta)", cor: colors.success, sufixo: "h" },
  ];

  return (
    <PortalShell>
      {/* Cascata de entrada — mesmo padrão de /inicio, /rs, /dashboard e /indicadores. */}
      <style>{`
        @keyframes capCascade { from { opacity: 0; transform: translateY(10px); } to { opacity: 1; transform: translateY(0); } }
        .cap-cascade { opacity: 0; }
        .cap-cascade.cap-play { animation: capCascade .5s cubic-bezier(.16,1,.3,1) forwards; }
        @media (prefers-reduced-motion: reduce) {
          .cap-cascade, .cap-cascade.cap-play { animation: none !important; opacity: 1 !important; transform: none !important; }
        }
      `}</style>

      <div style={{ marginBottom: 20 }}>
        <PageHero
          eyebrow="CH por instrutor · CH efetiva do time"
          title="Capacidade x Realizado"
          subtitle="Calculado automaticamente a partir das turmas e do cronograma já registrados no sistema — nada aqui exige lançamento manual adicional do time."
          actions={
            <div style={{ display: "flex", gap: 8 }}>
              <select value={mesesFiltro} onChange={(e) => setMesesFiltro(Number(e.target.value))} style={selectFiltro}>
                {MESES_OPCOES.map((m) => <option key={m} value={m}>{m === 1 ? "Mês atual" : `Últimos ${m} meses`}</option>)}
              </select>
              <select value={operacaoFiltro} onChange={(e) => setOperacaoFiltro(e.target.value)} style={selectFiltro}>
                <option value="">Todas as operações</option>
                {operacoes.map((op) => <option key={op} value={op}>{op}</option>)}
              </select>
            </div>
          }
        />
      </div>

      <div style={{ display: "flex", gap: 8, marginBottom: 20 }}>
        <button style={aba === "time" ? abaBtnAtiva : abaBtn} onClick={() => setAba("time")}>Visão do time</button>
        <button style={aba === "instrutor" ? abaBtnAtiva : abaBtn} onClick={() => setAba("instrutor")}>Scorecard por instrutor</button>
        <button style={aba === "cadastro" ? abaBtnAtiva : abaBtn} onClick={() => setAba("cadastro")}>Instrutores</button>
      </div>

      {aba === "cadastro" && <CadastroInstrutores />}

      {aba === "time" && (
      <>
      {erro && <div style={errBox}>{erro}</div>}
      {loading ? (
        <p style={{ color: "#64748b" }}>Carregando indicadores…</p>
      ) : (
        <>
          {/* Nota: estes indicadores frequentemente vêm com 1 casa decimal
             (ex.: ocupação 3,9%) — por isso NÃO usam ContadorAnimado aqui.
             O contador anima arredondando para inteiro a cada frame (e no
             valor final), o que trocaria "3,9%" por "4%" e mudaria o dado
             exibido, não só a forma. A cascata de entrada (fade + slide)
             ainda se aplica normalmente, só o "contar" fica de fora. */}
          <div className={`cap-cascade ${revelado ? "cap-play" : ""}`} style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 14, marginBottom: 20 }}>
            <StatCard title="Instrutores com meta cadastrada" value={`${fmt(ind.instrutores_com_meta)} de ${fmt(ind.instrutores_total)}`} accent={colors.navy} />
            <StatCard title="Ocupação (quem tem meta)" value={fmtPct(ind.ocupacao_time_pct)} accent={colors.info} />
            <StatCard title="CH programada (turmas)" value={`${fmt(ind.hc_programado_periodo)}h`} accent={colors.primary} />
            <StatCard title="CH efetiva realizada" value={`${fmt(ind.hc_realizado_periodo)}h`} accent={colors.success} />
            <StatCard title="Aderência geral" value={fmtPct(ind.aderencia_geral_pct)} accent={colors.accent} />
          </div>

          {/* Decisão de 29/09/2026: "% de ocupação" só existe pra quem tem meta
             cadastrada (ver proposta-revisao-ocupacao-capacidade-2026-09-28.md) —
             por isso os dois funis abaixo, em vez de um único "% do time":
             o primeiro mostra quantos instrutores têm meta pra comparar (a
             lacuna de configuração), o segundo mostra o volume real entregue
             (programado → realizado), que já é honesto por natureza. */}
          <div className={`cap-cascade ${revelado ? "cap-play" : ""}`} style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 20, marginBottom: 20, alignItems: "start", animationDelay: ".03s" }}>
            <div style={card}>
              <div style={cardTitle}>Cobertura de meta de capacidade</div>
              <Funil
                etapas={[
                  { label: "Instrutores ativos", valor: ind.instrutores_total || 0, cor: colors.neutral },
                  { label: "Com meta de capacidade cadastrada", valor: ind.instrutores_com_meta || 0, cor: colors.accent },
                ]}
                revelado={revelado}
              />
              <p style={{ fontSize: 12, color: "#94a3b8", marginTop: 10, marginBottom: 0 }}>
                Só quem tem uma meta cadastrada (ajuste manual, na configuração abaixo) aparece com % de ocupação nas telas — o restante do time é mostrado por volume (horas em sala + atividades / turmas), sem comparar contra um teto genérico.
              </p>
            </div>
            <div style={card}>
              <div style={cardTitle}>Aderência ao cronograma — programado × realizado</div>
              <Funil
                etapas={[
                  { label: "CH programada", valor: ind.hc_programado_periodo || 0, cor: colors.neutral },
                  { label: "CH realizada", valor: ind.hc_realizado_periodo || 0, cor: colors.success },
                ]}
                revelado={revelado}
              />
              <p style={{ fontSize: 12, color: "#94a3b8", marginTop: 10, marginBottom: 0 }}>
                Aderência geral: {fmtPct(ind.aderencia_geral_pct)} das horas programadas no cronograma foram de fato dadas no período.
              </p>
            </div>
          </div>

          <div className={`cap-cascade ${revelado ? "cap-play" : ""}`} style={{ ...card, animationDelay: ".05s" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap", gap: 10, marginBottom: 4 }}>
              <div>
                <div style={cardTitle}>
                  {escopoGrafico === "time" ? "CH programada × realizada — time todo" : "Capacidade (meta) × realizado — quem tem meta cadastrada"}
                </div>
                <p style={{ fontSize: 12, color: "#94a3b8", margin: "2px 0 0" }}>
                  {escopoGrafico === "time"
                    ? "Mesma conta de \"Aderência ao cronograma\" acima, mês a mês — todo o time, com ou sem meta cadastrada."
                    : "Comparação mês a mês só entre instrutores com meta cadastrada naquele mês."}
                </p>
              </div>
              {/* Total real do time em destaque — antes só aparecia escondido numa
                 nota de rodapé, dando a impressão de que o time realizou quase
                 nada (a visão "meta cadastrada" cobre só uma fatia pequena do
                 total). Agora é uma métrica de primeira classe, ao lado do
                 título, não uma ressalva em texto pequeno. */}
              <div style={{ textAlign: "right", flexShrink: 0 }}>
                <div style={{ fontSize: 11, color: "#94a3b8", textTransform: "uppercase", letterSpacing: ".04em" }}>Realizado total do time</div>
                <div style={{ fontSize: 22, fontWeight: 800, color: colors.success }}>{fmt(ind.hc_realizado_periodo)}h</div>
                <div style={{ fontSize: 11, color: "#94a3b8" }}>
                  {fmt(hcRealizadoSemMetaPeriodo)}h vieram de quem não tem meta cadastrada
                </div>
                {Number(ind.horas_tbt_repetidas_periodo || 0) > 0 && (
                  <div style={{ fontSize: 11, color: "#94a3b8", maxWidth: 300, marginLeft: "auto" }}>
                    Ações com mais de um instrutor (TBT) contam uma vez no total; em cada instrutor entram cheias (+{fmt(ind.horas_tbt_repetidas_periodo)}h somadas nos instrutores).
                  </div>
                )}
              </div>
            </div>

            {/* Filtro de escopo — pedido do Ramon (29/09/2026): a meta
               cadastrada pode ajudar a explicar o programado/realizado, mas
               o gráfico deve mostrar o geral por padrão, com isso como opção,
               não o contrário. */}
            <div style={{ display: "flex", gap: 6, margin: "10px 0 14px" }}>
              <button
                style={escopoGrafico === "time" ? escopoBtnAtivo : escopoBtn}
                onClick={() => setEscopoGrafico("time")}
              >
                Time todo
              </button>
              <button
                style={escopoGrafico === "meta" ? escopoBtnAtivo : escopoBtn}
                onClick={() => setEscopoGrafico("meta")}
              >
                Só quem tem meta cadastrada
              </button>
            </div>

            {tendenciaCapacidade.length > 0 ? (
              <GraficoBarraAgrupada
                dados={tendenciaCapacidade}
                grupos={escopoGrafico === "time" ? gruposGraficoTime : gruposGraficoMeta}
                semDado={escopoGrafico === "meta" ? semMetaCadastrada : undefined}
                revelado={revelado}
              />
            ) : (
              <p style={{ fontSize: 13, color: "#94a3b8" }}>Sem dados no período.</p>
            )}
            <p style={{ fontSize: 12, color: "#94a3b8", marginTop: 12, marginBottom: 0 }}>
              {escopoGrafico === "time"
                ? "\"CH programada\" soma o cronograma de todo instrutor ativo (com ou sem meta cadastrada) — é o mesmo número do card \"Aderência ao cronograma\" acima, mês a mês."
                : "Meses marcados \"sem meta\" não tinham nenhum instrutor com meta de capacidade cadastrada — por isso não aparecem como zero, que sugeriria uma meta muito baixa em vez de nenhuma meta configurada."}
            </p>
          </div>

          <div className={`cap-cascade ${revelado ? "cap-play" : ""}`} style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 20, marginTop: 20, alignItems: "start", animationDelay: ".1s" }}>
            <div style={card}>
              <div style={cardTitle}>Com meta cadastrada — % de ocupação ({janela})</div>
              {capacityComMeta.length > 0 ? (
                <BarraHorizontal
                  dados={capacityComMeta}
                  labelKey="instrutor" valueKey="ocupacao_pct" sufixo="%" maxValor={140}
                  corPorItem={(r) => corPorOcupacao(r.ocupacao_pct)}
                  subtitulo={(r) => `${fmt(r.total_90d)}h realizadas · ${fmt(r.programado_90d || 0)}h programadas / ${fmt(r.capacidade_90d)}h`}
                  revelado={revelado}
                />
              ) : (
                <p style={{ fontSize: 13, color: "#94a3b8" }}>Nenhum instrutor com meta cadastrada neste período.</p>
              )}
            </div>
            <div style={card}>
              <div style={cardTitle}>Sem meta cadastrada — horas em sala + atividades ({janela})</div>
              {capacitySemMeta.length > 0 ? (
                <BarraHorizontal
                  dados={capacitySemMeta}
                  labelKey="instrutor" valueKey="total_90d" sufixo="h"
                  cor={colors.primary}
                  revelado={revelado}
                />
              ) : (
                <p style={{ fontSize: 13, color: "#94a3b8" }}>Todo instrutor ativo já tem meta cadastrada neste período.</p>
              )}
            </div>
          </div>

          <details style={{ marginTop: 12 }}>
            <summary style={detailsSummary}>Ver tabela completa — capacity x consumido por instrutor ({janela})</summary>
            <div className={`cap-cascade ${revelado ? "cap-play" : ""}`} style={{ ...card, marginTop: 10 }}>
              <div style={{ overflowX: "auto" }}>
                <table style={table}>
                  <thead>
                    <tr style={theadRow}>
                      <th style={th}>Instrutor</th>
                      {(capacity?.meses || []).map((m) => <th key={m} style={{ ...th, textAlign: "right" }}>{m}</th>)}
                      <th style={{ ...th, textAlign: "right" }}>Sala</th>
                      <th style={{ ...th, textAlign: "right" }}>Atividades</th>
                      <th style={{ ...th, textAlign: "right" }}>Realizado {mesesFiltro}m</th>
                      <th style={{ ...th, textAlign: "right" }}>Programado</th>
                      <th style={{ ...th, textAlign: "right" }}>A realizar</th>
                      <th style={{ ...th, textAlign: "right" }}>Cap. {mesesFiltro}m</th>
                      <th style={{ ...th, textAlign: "right" }}>% Ocupação</th>
                      <th style={{ ...th, textAlign: "right" }}>% Programada</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(capacity?.itens || []).map((row) => (
                      <tr key={row.instrutor} style={tr}>
                        <td style={{ ...td, fontWeight: 700 }}>{row.instrutor}</td>
                        {(capacity?.meses || []).map((m) => <td key={m} style={{ ...td, textAlign: "right" }}>{fmt(row.meses[m] || 0)}</td>)}
                        <td style={{ ...td, textAlign: "right" }}>{fmt(row.sala_90d ?? row.total_90d)}</td>
                        <td style={{ ...td, textAlign: "right" }}>{fmt(row.atividades_90d || 0)}</td>
                        <td style={{ ...td, textAlign: "right", fontWeight: 700 }}>{fmt(row.total_90d)}</td>
                        <td style={{ ...td, textAlign: "right" }}>{fmt(row.programado_90d || 0)}</td>
                        <td style={{ ...td, textAlign: "right" }}>{fmt(row.a_realizar_90d || 0)}</td>
                        <td style={{ ...td, textAlign: "right" }}>{row.tem_meta ? fmt(row.capacidade_90d) : "—"}</td>
                        <td style={{ ...td, textAlign: "right" }}>{row.tem_meta ? fmtPct(row.ocupacao_pct) : "sem meta"}</td>
                        <td style={{ ...td, textAlign: "right" }}>{row.tem_meta ? fmtPct(row.ocupacao_programada_pct) : "sem meta"}</td>
                      </tr>
                    ))}
                    {(!capacity?.itens || capacity.itens.length === 0) && (
                      <tr><td style={td} colSpan={99}>Nenhuma turma ou cronograma encontrado para o período.</td></tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </details>

          <details style={{ marginTop: 20 }}>
            <summary style={detailsSummary}>Ver detalhe — capacidade por instrutor × cliente ({janela})</summary>
            <div className={`cap-cascade ${revelado ? "cap-play" : ""}`} style={{ ...card, marginTop: 10 }}>
              <p style={{ fontSize: 12.5, color: "#94a3b8", marginTop: -6, marginBottom: 12 }}>
                Quanto de cada instrutor foi pra cada cliente no período — capacidade e ocupação continuam sendo do instrutor como um todo (não existe uma "capacidade" separada por cliente, só a hora realizada é fatiada por cliente). "% Ocupação" só aparece pra quem tem meta cadastrada.
              </p>
              <div style={{ overflowX: "auto" }}>
                <table style={table}>
                  <thead>
                    <tr style={theadRow}>
                      <th style={th}>Instrutor</th>
                      {(porCliente?.clientes || []).map((c) => <th key={c} style={{ ...th, textAlign: "right" }}>{c}</th>)}
                      <th style={{ ...th, textAlign: "right" }}>Total realizado</th>
                      <th style={{ ...th, textAlign: "right" }}>Capacidade</th>
                      <th style={{ ...th, textAlign: "right" }}>% Ocupação</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(porCliente?.itens || []).map((row) => (
                      <tr key={row.instrutor} style={tr}>
                        <td style={{ ...td, fontWeight: 700 }}>{row.instrutor}</td>
                        {(porCliente?.clientes || []).map((c) => (
                          <td key={c} style={{ ...td, textAlign: "right" }}>{fmt(row.por_cliente[c] || 0)}</td>
                        ))}
                        <td style={{ ...td, textAlign: "right", fontWeight: 700 }}>{fmt(row.total_realizado)}</td>
                        <td style={{ ...td, textAlign: "right" }}>{row.tem_meta ? fmt(row.capacidade_total) : "—"}</td>
                        <td style={{ ...td, textAlign: "right" }}>{row.tem_meta ? fmtPct(row.ocupacao_pct) : "sem meta"}</td>
                      </tr>
                    ))}
                    {(!porCliente?.itens || porCliente.itens.length === 0) && (
                      <tr><td style={td} colSpan={99}>Nenhuma hora realizada por instrutor ativo no período.</td></tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </details>

          <div className={`cap-cascade ${revelado ? "cap-play" : ""}`} style={{ display: "grid", gridTemplateColumns: "1.2fr 1fr", gap: 20, marginTop: 20, alignItems: "start", animationDelay: ".15s" }}>
            <div style={card}>
              <div style={cardTitle}>Ranking de instrutores — CH realizada ({janela})</div>
              {rankingComMedalha.length > 0 ? (
                <BarraHorizontal
                  dados={rankingComMedalha}
                  labelKey="instrutor" valueKey="horas_realizadas" sufixo="h"
                  cor={colors.primary} revelado={revelado}
                  subtitulo={(r) => `${r.medalha} ${r.tem_meta ? `${fmtPct(r.pct_capacidade)} da meta` : "sem meta cadastrada"}`}
                />
              ) : (
                <p style={{ fontSize: 13, color: "#94a3b8" }}>Sem CH realizada no período.</p>
              )}
            </div>

            <div style={card}>
              <div style={cardTitle}>Alertas de ocupação (mês atual)</div>
              <p style={{ fontSize: 11.5, color: "#94a3b8", marginTop: -8, marginBottom: 10 }}>
                Só considera quem tem meta cadastrada — sem meta não há "faixa saudável" pra comparar.
              </p>
              {(alertas?.itens || []).length === 0 ? (
                <p style={{ color: "#64748b", fontSize: 13 }}>Nenhum instrutor com meta cadastrada fora da faixa saudável (40%–100%) neste momento.</p>
              ) : (
                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  {alertas.itens.map((a) => (
                    <div key={a.instrutor} style={alertRow}>
                      <span>{a.status_emoji} <strong>{a.instrutor}</strong></span>
                      <span>{fmtPct(a.ocupacao_pct)} — {STATUS_LABEL[a.status] || a.status}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          <div className={`cap-cascade ${revelado ? "cap-play" : ""}`} style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 20, marginTop: 20, alignItems: "start", animationDelay: ".2s" }}>
            <div style={card}>
              <div style={cardTitle}>Distribuição por operação (todos os clientes)</div>
              {distribuicaoFatias.length > 0 ? (
                <>
                  <Donut fatias={distribuicaoFatias} total={distribuicao?.total_horas} revelado={revelado} />
                  <div style={{ overflowX: "auto", marginTop: 18 }}>
                    <table style={table}>
                      <thead>
                        <tr style={theadRow}><th style={th}>Operação</th><th style={{ ...th, textAlign: "right" }}>Horas</th><th style={{ ...th, textAlign: "right" }}>% do total</th></tr>
                      </thead>
                      <tbody>
                        {(distribuicao?.itens || []).map((c) => (
                          <tr key={c.operacao} style={tr}>
                            <td style={td}>{c.operacao}</td>
                            <td style={{ ...td, textAlign: "right" }}>{fmt(c.horas)}</td>
                            <td style={{ ...td, textAlign: "right" }}>{fmtPct(c.pct_sobre_total)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              ) : (
                <p style={{ fontSize: 13, color: "#94a3b8" }}>Sem turmas registradas ainda.</p>
              )}
            </div>

            <div style={card}>
              <div style={cardTitle}>Aderência por tema {operacaoFiltro ? `— ${operacaoFiltro}` : "(todas as operações)"}</div>
              {temas.length > 0 ? (
                <BarraHorizontal
                  dados={temas}
                  labelKey="tema" valueKey="aderencia_pct" maxValor={100} sufixo="%"
                  maxItens={12} revelado={revelado}
                  corPorItem={(t) => corPorAderencia(t.aderencia_pct)}
                  subtitulo={(t) => `${fmt(t.hc_realizado)}h / ${fmt(t.hc_programado)}h`}
                />
              ) : (
                <p style={{ fontSize: 13, color: "#94a3b8" }}>Sem turmas registradas ainda.</p>
              )}
            </div>
          </div>

          {/* ── Configuração: regra automática + overrides manuais ── */}
          <div style={{ marginTop: 20 }}>
            <button style={btnConfig} onClick={() => setConfigAberta((v) => !v)}>
              {configAberta ? "▲ Fechar configuração de capacidade" : "⚙ Configurar regra automática e exceções por instrutor"}
            </button>

            {configAberta && (
              <div style={{ ...card, marginTop: 10 }}>
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1.4fr", gap: 24 }}>

                  {/* Regra padrão */}
                  <div>
                    <div style={cardTitle}>Regra de referência (só um cálculo de apoio)</div>
                    <p style={{ fontSize: 12, color: "#64748b", marginTop: -8, marginBottom: 12 }}>
                      Desde 29/09/2026 este valor NÃO é mais aplicado automaticamente a ninguém — servia como teto padrão de 132h/mês pra todo instrutor sem ajuste manual, o que gerava um "% de ocupação" enganoso (parecia ociosidade sem ser). Agora é só uma referência de cálculo (horas por dia × dias trabalhados) pra ajudar a decidir o valor de uma meta manual ao lado. Quem não tem meta cadastrada aparece por volume (horas/turmas), sem porcentagem.
                    </p>
                    {regraMsg.texto && (
                      <div style={regraMsg.tipo === "erro" ? msgErro : msgOk}>{regraMsg.texto}</div>
                    )}
                    <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                      <CField label="Horas por dia trabalhado">
                        <input type="number" step="0.5" value={regraForm.horas_dia_padrao}
                          onChange={(e) => setRegraForm((p) => ({ ...p, horas_dia_padrao: e.target.value }))}
                          style={cInput} />
                      </CField>
                      <CField label="Dias trabalhados no mês">
                        <input type="number" step="1" value={regraForm.dias_mes_padrao}
                          onChange={(e) => setRegraForm((p) => ({ ...p, dias_mes_padrao: e.target.value }))}
                          style={cInput} />
                      </CField>
                      {regraForm.horas_dia_padrao !== "" && regraForm.dias_mes_padrao !== "" && (
                        <span style={{ fontSize: 12, color: "#64748b" }}>
                          Capacidade automática por instrutor: {fmt(Number(regraForm.horas_dia_padrao) * Number(regraForm.dias_mes_padrao))}h/mês
                        </span>
                      )}
                      <button style={btnCoral} onClick={salvarRegra} disabled={regraSalvando}>
                        {regraSalvando ? "Salvando…" : "Salvar regra padrão"}
                      </button>
                      {regra?.atualizado_em && (
                        <span style={{ fontSize: 11, color: "#94a3b8" }}>
                          Última atualização: {new Date(regra.atualizado_em).toLocaleString("pt-BR")}
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Overrides manuais */}
                  <div>
                    <div style={cardTitle}>Meta de capacidade por instrutor/mês</div>
                    <p style={{ fontSize: 12, color: "#64748b", marginTop: -8, marginBottom: 12 }}>
                      Esta é a única forma de um instrutor ganhar "% de ocupação" nas telas de Capacidade e Scorecard — cadastre aqui a meta real de horas em sala esperada dele no mês (ex.: 40h, não 132h) para comparar contra o realizado.
                    </p>
                    {overrideMsg.texto && (
                      <div style={overrideMsg.tipo === "erro" ? msgErro : msgOk}>{overrideMsg.texto}</div>
                    )}
                    <div style={overrideFormGrid}>
                      <CField label="Instrutor" full>
                        <select value={overrideForm.instrutor}
                          onChange={(e) => setOverrideForm((p) => ({ ...p, instrutor: e.target.value }))} style={cInput}>
                          <option value="">Selecione…</option>
                          {instrutores.map((i) => <option key={i} value={i}>{i}</option>)}
                        </select>
                      </CField>
                      <CField label="Ano">
                        <input type="number" value={overrideForm.ano}
                          onChange={(e) => setOverrideForm((p) => ({ ...p, ano: e.target.value }))} style={cInput} />
                      </CField>
                      <CField label="Mês">
                        <select value={overrideForm.mes}
                          onChange={(e) => setOverrideForm((p) => ({ ...p, mes: e.target.value }))} style={cInput}>
                          <option value="">—</option>
                          {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => <option key={m} value={m}>{m}</option>)}
                        </select>
                      </CField>
                      <CField label="Capacidade (h)">
                        <input type="number" value={overrideForm.horas_capacidade}
                          onChange={(e) => setOverrideForm((p) => ({ ...p, horas_capacidade: e.target.value }))} style={cInput} />
                      </CField>
                      <CField label="Observações" full>
                        <input value={overrideForm.observacoes}
                          onChange={(e) => setOverrideForm((p) => ({ ...p, observacoes: e.target.value }))}
                          placeholder="Opcional" style={cInput} />
                      </CField>
                    </div>
                    <button style={{ ...btnCoral, marginTop: 10 }} onClick={salvarOverride} disabled={overrideSalvando}>
                      {overrideSalvando ? "Salvando…" : "Salvar ajuste"}
                    </button>

                    <div style={{ marginTop: 16 }}>
                      <div style={{ fontSize: 12, fontWeight: 700, color: "#64748b", textTransform: "uppercase", marginBottom: 8 }}>
                        Ajustes cadastrados ({overrides.length})
                      </div>
                      {overrides.length === 0 && <p style={{ fontSize: 13, color: "#94a3b8" }}>Nenhum ajuste manual cadastrado.</p>}
                      <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                        {overrides.map((o) => (
                          <div key={o.id} style={overrideItem}>
                            <div>
                              <strong>{o.instrutor}</strong> — {String(o.mes).padStart(2, "0")}/{o.ano}
                              <span style={{ color: "#64748b" }}> · {fmt(o.horas_capacidade)}h</span>
                              {o.observacoes && <div style={{ fontSize: 12, color: "#94a3b8" }}>{o.observacoes}</div>}
                            </div>
                            <button style={btnExcluirOverride} onClick={() => excluirOverride(o.id)}>remover</button>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        </>
      )}
      </>
      )}

      {aba === "instrutor" && (
        <ScorecardInstrutor
          periodoTipo={scPeriodoTipo} setPeriodoTipo={setScPeriodoTipo}
          ano={scAno} setAno={setScAno}
          mes={scMes} setMes={setScMes}
          trimestre={scTrimestre} setTrimestre={setScTrimestre}
          instrutor={scInstrutor} setInstrutor={setScInstrutor}
          opcoesInstrutor={scInstrutoresOpcoes}
          dados={scDados} loading={scLoading} erro={scErro}
          exportando={scExportando} onExportar={exportarScorecard}
          revelado={revelado}
        />
      )}
    </PortalShell>
  );
}

function ScorecardInstrutor({
  periodoTipo, setPeriodoTipo, ano, setAno, mes, setMes, trimestre, setTrimestre,
  instrutor, setInstrutor, opcoesInstrutor, dados, loading, erro, exportando, onExportar,
  revelado,
}) {
  const itens = dados?.itens || [];
  const medias = dados?.medias_time;
  const vendoTodos = !instrutor;
  const item = !vendoTodos ? itens.find((i) => i.instrutor === instrutor) : null;
  const itensComIndice = itens.filter((i) => i.indice_geral !== null && i.indice_geral !== undefined);

  return (
    <>
      <div style={{ ...card, marginBottom: 20 }}>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "flex-end", justifyContent: "space-between" }}>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
            <CField label="Período">
              <select value={periodoTipo} onChange={(e) => setPeriodoTipo(e.target.value)} style={cInput}>
                <option value="mensal">Mensal</option>
                <option value="trimestral">Trimestral</option>
              </select>
            </CField>
            <CField label="Ano">
              <input type="number" value={ano} onChange={(e) => setAno(e.target.value)} style={{ ...cInput, width: 90 }} />
            </CField>
            {periodoTipo === "mensal" ? (
              <CField label="Mês">
                <select value={mes} onChange={(e) => setMes(e.target.value)} style={cInput}>
                  {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => <option key={m} value={m}>{String(m).padStart(2, "0")}</option>)}
                </select>
              </CField>
            ) : (
              <CField label="Trimestre">
                <select value={trimestre} onChange={(e) => setTrimestre(e.target.value)} style={cInput}>
                  {[1, 2, 3, 4].map((t) => <option key={t} value={t}>{t}º (T{t})</option>)}
                </select>
              </CField>
            )}
            <CField label="Instrutor">
              <select value={instrutor} onChange={(e) => setInstrutor(e.target.value)} style={cInput}>
                <option value="">Todos (ranking)</option>
                {opcoesInstrutor.map((i) => <option key={i} value={i}>{i}</option>)}
              </select>
            </CField>
          </div>
          <button style={btnCoral} onClick={onExportar} disabled={exportando || loading || !dados}>
            {exportando ? "Exportando…" : "⭳ Exportar"}
          </button>
        </div>
        <p style={{ fontSize: 12, color: "#94a3b8", marginTop: 10, marginBottom: 0 }}>
          O índice geral considera só a frequência. NPS e nota de avaliação aparecem à parte, como informação, sem entrar nessa conta.
        </p>
      </div>

      {erro && <div style={errBox}>{erro}</div>}
      {loading ? (
        <p style={{ color: "#64748b" }}>Carregando desempenho…</p>
      ) : !dados ? null : vendoTodos ? (
        <>
          {medias && (
            <div className={`cap-cascade ${revelado ? "cap-play" : ""}`} style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 14, marginBottom: 20 }}>
              <StatCard title="Índice geral (média do time)" value={medias.indice_geral ?? "—"} accent={colors.accent} />
              <StatCard title="Frequência média do time" value={fmtPct(medias.frequencia_pct)} accent={colors.primary} />
              <StatCard title="NPS médio do time" value={medias.nps_score ?? "—"} accent={colors.info} />
              <StatCard
                title="Ocupação média (quem tem meta)"
                value={fmtPct(medias.ocupacao_pct)}
                accent={colors.navy}
              />
            </div>
          )}
          {medias && (
            <p style={{ fontSize: 12, color: "#94a3b8", marginTop: -12, marginBottom: 20 }}>
              {medias.instrutores_com_meta} de {medias.instrutores_com_atividade_ch} instrutores com aula dada no período têm meta de capacidade cadastrada — a média de ocupação acima é só desses; os demais aparecem por volume (horas/turmas) na tabela abaixo.
            </p>
          )}

          <div className={`cap-cascade ${revelado ? "cap-play" : ""}`} style={{ ...card, animationDelay: ".05s" }}>
            <div style={cardTitle}>Ranking — índice geral por instrutor</div>
            {itensComIndice.length > 0 ? (
              <BarraHorizontal
                dados={itensComIndice}
                labelKey="instrutor" valueKey="indice_geral"
                cor={colors.accent} maxValor={100}
                subtitulo={(i) => `${i.posicao_no_time ?? "—"}º · freq. ${fmtPct(i.frequencia.media_pct)}`}
                revelado={revelado}
              />
            ) : (
              <p style={{ fontSize: 13, color: "#94a3b8" }}>Nenhum instrutor com índice geral calculado nesse período.</p>
            )}

            <details style={{ marginTop: 16 }}>
              <summary style={detailsSummary}>Ver tabela completa (frequência, NPS, avaliação, ocupação)</summary>
              <div style={{ overflowX: "auto", marginTop: 10 }}>
                <table style={table}>
                  <thead>
                    <tr style={theadRow}>
                      <th style={th}>#</th><th style={th}>Instrutor</th>
                      <th style={{ ...th, textAlign: "right" }}>Índice geral</th>
                      <th style={{ ...th, textAlign: "right" }}>Frequência</th>
                      <th style={{ ...th, textAlign: "right" }}>NPS</th>
                      <th style={{ ...th, textAlign: "right" }}>Avaliação (cobertura)</th>
                      <th style={{ ...th, textAlign: "right" }}>Ocupação CH</th>
                    </tr>
                  </thead>
                  <tbody>
                    {itens
                      .slice()
                      .sort((a, b) => (b.indice_geral ?? -Infinity) - (a.indice_geral ?? -Infinity))
                      .map((i) => (
                        <tr key={i.instrutor} style={tr}>
                          <td style={td}>{i.posicao_no_time ?? "—"}</td>
                          <td style={{ ...td, fontWeight: 700 }}>{i.instrutor}</td>
                          <td style={{ ...td, textAlign: "right" }}>{i.indice_geral ?? "—"}</td>
                          <td style={{ ...td, textAlign: "right" }}>{fmtPct(i.frequencia.media_pct)}</td>
                          <td style={{ ...td, textAlign: "right" }}>{i.nps.nps_score ?? "—"}</td>
                          <td style={{ ...td, textAlign: "right" }}>
                            {i.avaliacao.nota_prova_media != null ? fmt(i.avaliacao.nota_prova_media) : "—"}
                            {" "}
                            <span style={{ color: "#94a3b8" }}>({i.avaliacao.turmas_com_avaliacao}/{i.avaliacao.turmas_no_periodo})</span>
                          </td>
                          <td style={{ ...td, textAlign: "right" }}>
                            {i.ch.tem_meta
                              ? fmtPct(i.ch.ocupacao_pct)
                              : <span style={{ color: "#94a3b8" }}>{fmt(i.ch.horas_realizadas)}h/{i.ch.turmas}t</span>}
                          </td>
                        </tr>
                      ))}
                    {itens.length === 0 && <tr><td style={td} colSpan={7}>Nenhum instrutor com atividade nesse período.</td></tr>}
                  </tbody>
                </table>
              </div>
            </details>
          </div>
        </>
      ) : !item ? (
        <p style={{ color: "#64748b" }}>Sem dados para esse instrutor no período selecionado.</p>
      ) : (
        <>
          <div className={`cap-cascade ${revelado ? "cap-play" : ""}`} style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 14, marginBottom: 20 }}>
            <StatCard
              title="Índice geral"
              value={item.indice_geral ?? "—"}
              accent={colors.accent}
            />
            <StatCard title="Posição no time" value={item.posicao_no_time ? `${item.posicao_no_time}º de ${item.total_no_ranking}` : "—"} accent={colors.navy} />
            <StatCard title="Frequência das turmas" value={fmtPct(item.frequencia.media_pct)} accent={colors.primary} />
            <StatCard
              title={item.ch.tem_meta ? "Ocupação (CH)" : "CH realizada (sem meta cadastrada)"}
              value={item.ch.tem_meta ? fmtPct(item.ch.ocupacao_pct) : `${fmt(item.ch.horas_realizadas)}h / ${item.ch.turmas} turma(s)`}
              accent={colors.info}
            />
            <StatCard title="NPS score" value={item.nps.nps_score ?? "—"} accent={colors.success} />
          </div>

          {item.ch && Number(item.ch.horas_atividades) > 0 && (
            <p style={{ fontSize: 13, color: "#334155", marginTop: -8, marginBottom: 16 }}>
              CH do período: <strong>{fmt(item.ch.horas_sala)}h em sala</strong> + <strong>{fmt(item.ch.horas_atividades)}h em atividades</strong> = {fmt(item.ch.horas_realizadas)}h
              {item.rotina?.revisoes_plano ? ` · ${item.rotina.revisoes_plano} revisão(ões) do plano de aula` : ""}
              {item.rotina?.aderencia_pct != null ? ` · aderência à rotina ${fmtPct(item.rotina.aderencia_pct)}` : ""}
            </p>
          )}

          {medias && (
            <p style={{ fontSize: 12, color: "#64748b", marginTop: -8, marginBottom: 16 }}>
              Média do time no período: índice geral {medias.indice_geral ?? "—"}, frequência {fmtPct(medias.frequencia_pct)}, NPS {medias.nps_score ?? "—"}, ocupação {fmtPct(medias.ocupacao_pct)} (só de quem tem meta cadastrada).
            </p>
          )}

          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 20 }}>
            <div style={card}>
              <div style={cardTitle}>Avaliação de turma</div>
              {item.avaliacao.turmas_no_periodo === 0 ? (
                <p style={{ fontSize: 13, color: "#94a3b8" }}>Nenhuma turma no período.</p>
              ) : (
                <>
                  <p style={{ fontSize: 13, color: "#334155", margin: "4px 0" }}>
                    Nota de prova (média): <strong>{item.avaliacao.nota_prova_media != null ? fmt(item.avaliacao.nota_prova_media) : "—"}</strong>
                  </p>
                  <p style={{ fontSize: 13, color: "#334155", margin: "4px 0" }}>
                    Nota de qualidade (média): <strong>{item.avaliacao.nota_qualidade_media != null ? fmt(item.avaliacao.nota_qualidade_media) : "—"}</strong>
                  </p>
                  <p style={{ fontSize: 12, color: "#94a3b8", marginTop: 8 }}>
                    Cobertura: {item.avaliacao.turmas_com_avaliacao} de {item.avaliacao.turmas_no_periodo} turmas com avaliação lançada ({fmtPct(item.avaliacao.cobertura_pct)}) — lançamento não é obrigatório, então cobertura baixa não é necessariamente desempenho ruim.
                  </p>
                </>
              )}
            </div>
            <div style={card}>
              <div style={cardTitle}>NPS</div>
              {item.nps.total_respostas === 0 ? (
                <p style={{ fontSize: 13, color: "#94a3b8" }}>Nenhuma resposta de NPS no período.</p>
              ) : (
                <>
                  <p style={{ fontSize: 13, color: "#334155", margin: "4px 0" }}>
                    Nota média: <strong>{fmt(item.nps.nota_media)}</strong> · {item.nps.total_respostas} resposta(s)
                  </p>
                  <p style={{ fontSize: 13, color: "#334155", margin: "4px 0" }}>
                    Promotores {item.nps.promotores} · Neutros {item.nps.neutros} · Detratores {item.nps.detratores}
                  </p>
                  {Array.isArray(item.nps.criterios) && item.nps.criterios.length > 0 && (
                    <p style={{ fontSize: 13, color: "#334155", margin: "4px 0" }}>
                      Questionário (1 a 5): {item.nps.criterios.map((c) => `${c.rotulo.split(" (")[0]} ${fmt(c.media)}`).join(" · ")}
                    </p>
                  )}
                </>
              )}
            </div>
          </div>
        </>
      )}
    </>
  );
}

function CField({ label, children, full = false }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 4, gridColumn: full ? "1 / -1" : "auto" }}>
      <span style={{ fontSize: 11, fontWeight: 700, color: "#64748b", textTransform: "uppercase" }}>{label}</span>
      {children}
    </div>
  );
}

/* ─── estilos ─────────────────────────────────── */
const card = { background: "#fff", border: "1px solid #e2e8f0", borderRadius: 16, padding: 20, boxShadow: "0 8px 18px rgba(15,23,42,.04)" };
const cardTitle = { fontSize: 15, fontWeight: 800, color: "#0f172a", marginBottom: 14 };
const table = { width: "100%", borderCollapse: "collapse", fontSize: 13 };
const theadRow = { textAlign: "left", color: "#64748b", fontSize: 11, textTransform: "uppercase" };
const th = { padding: "8px 10px" };
const tr = { borderBottom: "1px solid #eef2f7" };
const td = { padding: "8px 10px", color: "#334155" };
const errBox = { background: colors.dangerLight, color: colors.dangerText, padding: "10px 14px", borderRadius: 10, marginBottom: 16, fontSize: 13 };
const detailsSummary = { cursor: "pointer", fontSize: 13, fontWeight: 700, color: colors.accent, userSelect: "none", padding: "4px 0" };
const alertRow = { display: "flex", justifyContent: "space-between", fontSize: 13, padding: "8px 10px", background: "#f8fafc", borderRadius: 10 };
const selectFiltro = { height: 38, borderRadius: 10, border: "1px solid rgba(255,255,255,.4)", padding: "0 10px", fontSize: 13, background: "rgba(255,255,255,.12)", color: "#fff" };

const btnConfig = { width: "100%", background: "#f8fafc", border: "1px dashed #e2e8f0", borderRadius: 12, padding: "10px 16px", cursor: "pointer", fontSize: 13, fontWeight: 700, color: "#334155", textAlign: "left" };
const cInput = { height: 36, borderRadius: 9, border: "1px solid #e2e8f0", padding: "0 10px", fontSize: 13, color: "#334155", outline: "none", width: "100%", boxSizing: "border-box" };
const overrideFormGrid = { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(140px, 1fr))", gap: 10 };
const btnCoral = { background: colors.accent, color: "#fff", border: 0, borderRadius: 10, padding: "9px 18px", cursor: "pointer", fontWeight: 700, fontSize: 13 };
const msgErro = { background: colors.dangerLight, color: colors.dangerText, borderRadius: 8, padding: "8px 10px", fontSize: 12, fontWeight: 600, marginBottom: 10 };
const msgOk = { background: colors.successLight, color: colors.successText, borderRadius: 8, padding: "8px 10px", fontSize: 12, fontWeight: 600, marginBottom: 10 };
const overrideItem = { display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 10, background: "#f8fafc", border: "1px solid #e9eef4", borderRadius: 10, padding: "8px 12px", fontSize: 13 };
const btnExcluirOverride = { background: "none", border: "none", color: colors.dangerText, cursor: "pointer", fontSize: 12, fontWeight: 700, whiteSpace: "nowrap" };
const abaBtn = { background: "#f1f5f9", color: "#475569", border: "1px solid #e2e8f0", borderRadius: 10, padding: "9px 16px", cursor: "pointer", fontWeight: 700, fontSize: 13 };
const abaBtnAtiva = { ...abaBtn, background: colors.accent, color: "#fff", border: `1px solid ${colors.accent}` };
const escopoBtn = { background: "#f8fafc", color: "#64748b", border: "1px solid #e2e8f0", borderRadius: 8, padding: "6px 12px", cursor: "pointer", fontWeight: 700, fontSize: 12 };
const escopoBtnAtivo = { ...escopoBtn, background: colors.navy, color: "#fff", border: `1px solid ${colors.navy}` };
