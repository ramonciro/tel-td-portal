"use client";

import { useEffect, useMemo, useState } from "react";
import PortalShell from "../../components/PortalShell";
import PageHero from "../../components/PageHero";
import SectionCard from "../../components/SectionCard";
import StatCard from "../../components/StatCard";
import { apiFetch, apiDownload, getStoredUser, foiCancelada } from "../../services/api";
import { formatDateBR } from "../../lib/date";
import { colors, chart } from "../../lib/theme";
import { ContadorAnimado, BarraHorizontal } from "../../components/Charts";
import RadarResumoCard from "../radar/RadarResumoCard";
import ProgressoJornadas from "../../components/ProgressoJornadas";

function fmt(n) {
  return new Intl.NumberFormat("pt-BR").format(Number(n || 0));
}

// Pacote 3 (redesign, 16/09/2026): o Dashboard era "cartões soltos" numa
// pilha só — sem separar visualmente "Equipe" de "Oceano", por exemplo,
// como Ramon apontou. Este cabeçalho de seção agrupa os blocos existentes
// (nenhum bloco foi removido, só reorganizado sob um título).
function GroupHeader({ title, subtitle }) {
  return (
    <div style={groupHeader}>
      <div style={groupHeaderTop}>
        <span style={groupHeaderTitle}>{title}</span>
        <span style={groupHeaderLine} />
      </div>
      {subtitle && <p style={groupHeaderSubtitle}>{subtitle}</p>}
    </div>
  );
}

function formatDate(value) {
  return formatDateBR(value, "-");
}

function parseModalidade(descricao, modalidade) {
  if (modalidade === "presencial") return "Presencial";
  if (modalidade === "online") return "Online";
  const text = String(descricao || "");
  const match = text.match(/\[modalidade:([^\]]+)\]/i);
  const parsed = String(match?.[1] || "").trim().toLowerCase();
  if (parsed === "presencial") return "Presencial";
  if (parsed === "online") return "Online";
  return "-";
}

function getBadgeStyleByTax(value) {
  const number = Number(value || 0);
  if (number >= 90) return { background: colors.successLight, color: colors.successText, border: "1px solid #86efac" };
  if (number >= 80) return { background: colors.warningLight, color: colors.warningText, border: "1px solid #fcd34d" };
  return { background: colors.dangerLight, color: colors.dangerText, border: "1px solid #fca5a5" };
}

// Mesmos limiares de getBadgeStyleByTax, só que como cor sólida — usado nos
// rankings de barra (BarraHorizontal) de "Saúde por cliente"/"Instrutores no
// recorte", onde presença é um indicador de saúde (status), não uma métrica
// neutra de magnitude — por isso cor por item é intencional aqui.
function corPorPresenca(value) {
  const number = Number(value || 0);
  if (number >= 90) return colors.success;
  if (number >= 80) return colors.warning;
  return colors.danger;
}

// ---------------------------------------------------------------------------
// Filtros do painel (04/11/2026): atalhos de período, subtipo e filtros na URL.
// ---------------------------------------------------------------------------
const FILTROS_VAZIOS = {
  cliente: "",
  instrutor: "",
  supervisor: "",
  status: "",
  modalidade: "",
  subtipo: "",
  data_inicio: "",
  data_fim: "",
};

const ATALHOS_PERIODO = [
  { key: "hoje", label: "Hoje" },
  { key: "semana", label: "Esta semana" },
  { key: "mes", label: "Este mês" },
  { key: "90d", label: "Últimos 90 dias" },
  { key: "ano", label: "Este ano" },
];

function isoLocal(d) {
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

// Datas calculadas no fuso do navegador (não em UTC) para "hoje" ser o dia de quem olha a tela.
function periodoDoAtalho(key, base = new Date()) {
  const hoje = new Date(base.getFullYear(), base.getMonth(), base.getDate());
  let ini = hoje;
  let fim = hoje;
  if (key === "semana") {
    ini = new Date(hoje);
    ini.setDate(hoje.getDate() - ((hoje.getDay() + 6) % 7)); // segunda-feira
    fim = new Date(ini);
    fim.setDate(ini.getDate() + 6);
  } else if (key === "mes") {
    ini = new Date(hoje.getFullYear(), hoje.getMonth(), 1);
    fim = new Date(hoje.getFullYear(), hoje.getMonth() + 1, 0);
  } else if (key === "90d") {
    ini = new Date(hoje);
    ini.setDate(hoje.getDate() - 89);
  } else if (key === "ano") {
    ini = new Date(hoje.getFullYear(), 0, 1);
    fim = new Date(hoje.getFullYear(), 11, 31);
  }
  return { data_inicio: isoLocal(ini), data_fim: isoLocal(fim) };
}

function atalhoAtivo(filters) {
  if (!filters.data_inicio || !filters.data_fim) return "";
  const achado = ATALHOS_PERIODO.find((a) => {
    const p = periodoDoAtalho(a.key);
    return p.data_inicio === filters.data_inicio && p.data_fim === filters.data_fim;
  });
  return achado ? achado.key : "";
}

function filtrosDaUrl() {
  const out = { ...FILTROS_VAZIOS };
  try {
    const q = new URLSearchParams(window.location.search);
    Object.keys(FILTROS_VAZIOS).forEach((k) => {
      const v = q.get(k);
      if (v) out[k] = v;
    });
  } catch {}
  return out;
}

function buildFarois(kpis = {}, presencaPorCliente = [], ultimasTurmas = [], desempenhoResumo = null, acoes = {}) {
  const items = [];

  if (Number(kpis.pendentes || 0) > 0) {
    items.push({
      title: "Chamada pedindo fechamento",
      text: `${fmt(kpis.pendentes)} registro(s) ainda precisam ser concluídos para a leitura do dia ficar mais fiel.`,
      tone: Number(kpis.pendentes || 0) > 15 ? "danger" : "attention",
      acao: { label: "Fechar chamadas", href: "/presencas?status=" + encodeURIComponent("Chamada pendente") },
    });
  }

  const clienteMaisSensivel = [...presencaPorCliente].sort((a, b) => Number(a.taxa_presenca || 0) - Number(b.taxa_presenca || 0))[0];
  if (clienteMaisSensivel && Number(clienteMaisSensivel.total_turmas || 0) > 0) {
    items.push({
      title: "Cliente que merece olhar primeiro",
      text: `${clienteMaisSensivel.cliente} está com ${fmt(clienteMaisSensivel.taxa_presenca)}% de presença no recorte atual.`,
      tone: Number(clienteMaisSensivel.taxa_presenca || 0) >= 85 ? "ok" : "attention",
      acao: acoes.filtrarCliente ? { label: "Filtrar por este cliente", onClick: () => acoes.filtrarCliente(clienteMaisSensivel.cliente) } : undefined,
    });
  }

  const turmaPendente = ultimasTurmas.find((item) => Number(item.pendentes || 0) > 0);
  if (turmaPendente) {
    items.push({
      title: "Turma com pendência aberta",
      text: `${turmaPendente.tema || "Turma sem título"} ainda tem ${fmt(turmaPendente.pendentes)} pendência(s) para fechamento.`,
      tone: Number(turmaPendente.pendentes || 0) > 5 ? "danger" : "attention",
      acao: acoes.abrirTurma ? { label: "Ver presença por pessoa", onClick: () => acoes.abrirTurma(turmaPendente) } : undefined,
    });
  }

  const foraFaixa = desempenhoResumo?.fora_faixa_saudavel || [];
  if (foraFaixa.length > 0) {
    const algumCritico = foraFaixa.some((i) => i.status === "critico");
    items.push({
      title: "Instrutores fora da faixa saudável",
      text: `${fmt(foraFaixa.length)} instrutor(es) com frequência ou NPS fora da faixa saudável este mês (${foraFaixa.slice(0, 2).map((i) => i.instrutor).join(", ")}${foraFaixa.length > 2 ? "..." : ""}).`,
      tone: algumCritico ? "danger" : "attention",
      acao: { label: "Ver capacidade da equipe", href: "/capacidade" },
    });
  } else if (desempenhoResumo && Number(desempenhoResumo.instrutores_considerados || 0) > 0) {
    items.push({
      title: "Instrutores na faixa saudável",
      text: `Os ${fmt(desempenhoResumo.instrutores_considerados)} instrutor(es) com atividade este mês estão dentro da faixa saudável de frequência e NPS.`,
      tone: "ok",
    });
  }

  if (!items.length) {
    items.push({
      title: "Leitura tranquila",
      text: "Presença, chamadas e instrutores não apontam desvio neste recorte. Riscos de planejamento ficam no Radar da semana; use os filtros para aprofundar a análise.",
      tone: "ok",
    });
  }

  return items.slice(0, 4);
}

function buildNarrativa(kpis = {}, filters = {}) {
  const partes = [];
  const recortes = [];
  if (filters.cliente) recortes.push(`cliente ${filters.cliente}`);
  if (filters.instrutor) recortes.push(`instrutor ${filters.instrutor}`);
  if (filters.supervisor) recortes.push(`supervisor ${filters.supervisor}`);
  // filters.status já chega em Title Case direto do backend (ver
  // statusCanonicoDaTurma em dashboardTreinamentosController.js) — não
  // precisa mais de normalização própria aqui (essa normalização local é
  // que colapsava "Chamada pendente" em "Planejada" — bug corrigido junto
  // com a tabela "Turmas recentes" abaixo).
  if (filters.status) recortes.push(`status ${filters.status}`);
  if (filters.modalidade) recortes.push(`modalidade ${filters.modalidade === "online" ? "Online" : "Presencial"}`);
  if (filters.subtipo) recortes.push(`subtipo ${filters.subtipo}`);
  if (filters.data_inicio || filters.data_fim) {
    recortes.push(
      filters.data_inicio && filters.data_fim
        ? `período de ${formatDate(filters.data_inicio)} a ${formatDate(filters.data_fim)}`
        : filters.data_inicio
          ? `período a partir de ${formatDate(filters.data_inicio)}`
          : `período até ${formatDate(filters.data_fim)}`
    );
  }

  if (recortes.length) {
    partes.push(`Você está olhando um recorte por ${recortes.join(", ")}.`);
  } else {
    partes.push("Você está olhando a visão consolidada da operação.");
  }

  partes.push(`No período filtrado, a base reúne ${fmt(kpis.treinamentos || 0)} turma(s) e ${fmt(kpis.treinados || 0)} lançamento(s) de chamada.`);

  if (Number(kpis.taxa_presenca || 0) > 0) {
    partes.push(`A presença está em ${fmt(kpis.taxa_presenca)}%, com ${fmt(kpis.presentes || 0)} presença(s) confirmada(s).`);
  } else {
    partes.push("Ainda não há base suficiente para leitura de presença neste recorte.");
  }

  if (Number(kpis.pendentes || 0) > 0) {
    partes.push(`Ainda há ${fmt(kpis.pendentes || 0)} pendência(s) de chamada em aberto, então esse recorte pode mudar ao longo do dia.`);
  } else {
    partes.push("A chamada do período está bem encaminhada, sem pendência relevante.");
  }

  return partes;
}

export default function DashboardPage() {
  const [dados, setDados] = useState(null);
  const [erro, setErro] = useState("");
  const [loading, setLoading] = useState(true);
  const [drillDown, setDrillDown] = useState(null); // { turma, itens, loading }
  const [alertas, setAlertas] = useState({ turmasCriticas: [], necessidadesAtrasadas: [], chamadasPendentes: [] });
  const [capacidade, setCapacidade] = useState(null);
  const [capacidadeAlertas, setCapacidadeAlertas] = useState([]);
  const [capacidadeRanking, setCapacidadeRanking] = useState([]);
  const [capacidadeErro, setCapacidadeErro] = useState("");
  const [desempenhoResumo, setDesempenhoResumo] = useState(null);
  const [desempenhoErro, setDesempenhoErro] = useState("");
  const [resumoExecutivo, setResumoExecutivo] = useState(null);
  const [filters, setFilters] = useState(FILTROS_VAZIOS);
  // Os filtros nascem da URL (?cliente=...&subtipo=...), então a tela só carrega
  // depois de lê-la — assim um link compartilhado abre exatamente o mesmo recorte.
  const [filtrosProntos, setFiltrosProntos] = useState(false);
  const [radar, setRadar] = useState(undefined); // undefined = carregando; null = sem acesso/erro
  const [jornadasProgresso, setJornadasProgresso] = useState(undefined);
  const [mptResumo, setMptResumo] = useState(undefined); // Comprovação MPT agregada (sem nomes); null = sem acesso/erro
  const [alertasProntos, setAlertasProntos] = useState(false);

  useEffect(() => {
    setFilters(filtrosDaUrl());
    setFiltrosProntos(true);
  }, []);

  useEffect(() => {
    if (!filtrosProntos) return;
    // Perfis de outros módulos (RH, R&S, Núcleo, Metodologia) são mandados para a própria área pelo PortalShell.
    // Reescrever a URL aqui desfazia esse redirect e deixava a tela em "Acesso restrito" (corrigido em 13/11/2026).
    const u = getStoredUser();
    if (u && /_(rh|rs|nusp)$|^metodologia$/.test(String(u.perfil || ""))) return;
    try {
      const q = new URLSearchParams();
      Object.entries(filters).forEach(([k, v]) => {
        if (v) q.set(k, v);
      });
      const qs = q.toString();
      window.history.replaceState(null, "", qs ? `${window.location.pathname}?${qs}` : window.location.pathname);
    } catch {}
  }, [filters, filtrosProntos]);

  // Radar e progresso das jornadas: carregados uma vez, independentes dos filtros.
  useEffect(() => {
    let vivo = true;
    apiFetch("/preventivo/radar-semanal").then((r) => vivo && setRadar(r || null)).catch(() => vivo && setRadar(null));
    apiFetch("/dashboard/jornadas-progresso").then((r) => vivo && setJornadasProgresso(r || null)).catch(() => vivo && setJornadasProgresso(null));
    apiFetch("/mpt/resumo").then((r) => vivo && setMptResumo(r || null)).catch(() => vivo && setMptResumo(null));
    return () => { vivo = false; };
  }, []);

  // alertas: carregados uma vez, independente dos filtros do KPI abaixo —
  // "o que precisa de atenção hoje" não deveria mudar conforme você filtra
  // a tabela.
  useEffect(() => {
    async function carregarAlertas() {
      try {
        const [resumoData, necessidadesData] = await Promise.all([
          apiFetch("/presenca-resumo").catch(() => null),
          apiFetch("/necessidades").catch(() => null),
        ]);
        const turmas = Array.isArray(resumoData?.itens) ? resumoData.itens : [];
        const necessidades = Array.isArray(necessidadesData?.itens) ? necessidadesData.itens : [];

        setAlertas({
          turmasCriticas: turmas.filter((t) => t.classificacao === "Crítico" && t.status_turma !== "Sem treinandos"),
          necessidadesAtrasadas: necessidades.filter((n) => n.status_calculado === "atrasada"),
          chamadasPendentes: turmas.filter((t) => t.status_turma === "Chamada pendente"),
        });
      } catch {
        // alertas são um complemento — se falhar, o resto do dashboard segue normal
      } finally {
        setAlertasProntos(true);
      }
    }
    carregarAlertas();
  }, []);

  // Capacidade / CH por instrutor — mesmo motor automático da página
  // /capacidade (turma + cronograma, sem lançamento manual). Aqui é o resumo
  // do mês corrente para o coordenador ver de cara no Dashboard; o detalhe
  // completo (ranking, aderência por tema, distribuição por operação, meses
  // anteriores) continua em "CH por Instrutor". Reaproveita o filtro de
  // Cliente já existente no painel para não duplicar controles na tela.
  useEffect(() => {
    // O10: trocar o cliente rápido cancela a consulta anterior; só a última resposta chega à tela.
    const ctrl = new AbortController();
    async function carregarCapacidade() {
      try {
        setCapacidadeErro("");
        const qs = filters.cliente ? `?cliente=${encodeURIComponent(filters.cliente)}` : "";
        const opt = { signal: ctrl.signal };
        const [painelData, alertasData, rankingData] = await Promise.all([
          apiFetch(`/capacidade/painel${qs}`, opt),
          apiFetch(`/capacidade/alertas`, opt),
          apiFetch(`/capacidade/ranking${qs}${qs ? "&" : "?"}meses=1`, opt),
        ]);
        if (ctrl.signal.aborted) return;
        setCapacidade(painelData || null);
        setCapacidadeAlertas(Array.isArray(alertasData?.itens) ? alertasData.itens : []);
        setCapacidadeRanking(Array.isArray(rankingData?.itens) ? rankingData.itens : []);
      } catch (error) {
        if (foiCancelada(error) || ctrl.signal.aborted) return;
        setCapacidade(null);
        setCapacidadeErro(error.message || "Erro ao carregar capacidade da equipe.");
      }
    }
    carregarCapacidade();
    return () => ctrl.abort();
  }, [filters.cliente]);

  // Resumo executivo do desempenho de instrutor (frequência/NPS do mês
  // corrente) — item 5 da visão de universidade corporativa (ver
  // claude/visao-plataforma-educativa-instrutor-2026-09.md no projeto).
  // Mesmo espírito da Capacidade acima: carrega uma vez, não depende dos
  // filtros do painel — é sempre "o mês inteiro, o time todo".
  useEffect(() => {
    async function carregarDesempenho() {
      try {
        setDesempenhoErro("");
        const resumo = await apiFetch("/desempenho-instrutor/resumo-executivo");
        setDesempenhoResumo(resumo || null);
      } catch (error) {
        setDesempenhoResumo(null);
        setDesempenhoErro(error.message || "Erro ao carregar o resumo de desempenho dos instrutores.");
      }
    }
    carregarDesempenho();
  }, []);

  // Resumo executivo automático (Fase 3) — 2 a 4 frases prontas, geradas por
  // template (sem IA/LLM) a partir dos mesmos sinais de capacidade,
  // desempenho e presença já usados no e-mail diário de pendências. Cacheado
  // uma vez por dia no backend — carrega uma vez, não depende dos filtros.
  useEffect(() => {
    async function carregarResumoExecutivo() {
      try {
        const resumo = await apiFetch("/dashboard/resumo-executivo");
        setResumoExecutivo(resumo || null);
      } catch (error) {
        setResumoExecutivo(null);
      }
    }
    carregarResumoExecutivo();
  }, []);

  // Cascata de entrada — mesmo padrão já usado em /inicio e /rs. Liga só
  // depois que o KPI principal termina de carregar pela primeira vez, e não
  // religa a cada troca de filtro (senão a tela "piscaria" a cada clique).
  const [revelado, setRevelado] = useState(false);
  useEffect(() => {
    if (loading) return;
    const id = requestAnimationFrame(() => setRevelado(true));
    return () => cancelAnimationFrame(id);
  }, [loading]);

  useEffect(() => {
    // O10: cada troca de filtro cancela a consulta anterior; resposta antiga nunca sobrescreve a nova.
    const ctrl = new AbortController();
    async function carregar() {
      try {
        setErro("");
        setLoading(true);
        const params = new URLSearchParams();
        Object.entries(filters).forEach(([key, value]) => {
          if (value) params.set(key, value);
        });
        const path = params.toString() ? `/dashboard/treinamentos?${params.toString()}` : "/dashboard/treinamentos";
        const response = await apiFetch(path, { signal: ctrl.signal });
        if (ctrl.signal.aborted) return;
        setDados(response || null);
      } catch (error) {
        if (foiCancelada(error) || ctrl.signal.aborted) return;
        setErro(error.message || "Erro ao carregar dashboard.");
      } finally {
        if (!ctrl.signal.aborted) setLoading(false);
      }
    }
    if (filtrosProntos) carregar();
    return () => ctrl.abort();
  }, [filters, filtrosProntos]);

  const [exportando, setExportando] = useState(false);

  // O painel de capacidade devolve os últimos N meses (padrão 3). O rótulo
  // "período" não dizia isso e parecia o mês corrente — daí a CH realizada do
  // Dashboard não bater com as "Horas realizadas" do Indicadores, que somam
  // o histórico filtrado.
  const mesesPainel = capacidade?.periodo?.meses?.length || 3;
  const rotuloPeriodoCapacidade = mesesPainel === 1 ? "mês corrente" : `últimos ${mesesPainel} meses`;

  async function handleExportar() {
    try {
      setExportando(true);
      const params = new URLSearchParams();
      Object.entries(filters).forEach(([key, value]) => {
        if (value) params.set(key, value);
      });
      const path = params.toString() ? `/dashboard/treinamentos/exportar?${params.toString()}` : "/dashboard/treinamentos/exportar";
      await apiDownload(path, "dashboard-turmas.xlsx");
    } catch (error) {
      setErro(error.message || "Erro ao exportar turmas.");
    } finally {
      setExportando(false);
    }
  }

  async function abrirDrillDown(item) {
    setDrillDown({ turma: item, itens: [], loading: true });
    try {
      const resposta = await apiFetch(`/frequencia-individual?treinamento_id=${item.id}`);
      setDrillDown({ turma: item, itens: Array.isArray(resposta?.itens) ? resposta.itens : [], loading: false });
    } catch (error) {
      setDrillDown({ turma: item, itens: [], loading: false, erro: error.message });
    }
  }

  const kpis = dados?.kpis || {};
  const filtrosApi = dados?.filtros || {};
  const presencaPorCliente = dados?.presenca_por_cliente || [];
  const rankingInstrutores = dados?.ranking_instrutores || [];
  const ultimasTurmas = dados?.ultimas_turmas || [];

  const farois = useMemo(
    () =>
      buildFarois(kpis, presencaPorCliente, ultimasTurmas, desempenhoResumo, {
        filtrarCliente: (cliente) => setFilters((prev) => ({ ...prev, cliente })),
        abrirTurma: abrirDrillDown,
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [kpis, presencaPorCliente, ultimasTurmas, desempenhoResumo]
  );
  const narrativa = useMemo(() => buildNarrativa(kpis, filters), [kpis, filters]);

  const clienteOptions = Array.isArray(filtrosApi.clientes) ? filtrosApi.clientes : [];
  const instrutorOptions = Array.isArray(filtrosApi.instrutores) ? filtrosApi.instrutores : [];
  const supervisorOptions = Array.isArray(filtrosApi.supervisores) ? filtrosApi.supervisores : [];
  const statusOptions = Array.isArray(filtrosApi.status) ? filtrosApi.status : [];
  const modalidadeOptions = Array.isArray(filtrosApi.modalidades) ? filtrosApi.modalidades : [];
  const subtipoOptions = Array.isArray(filtrosApi.subtipos) ? filtrosApi.subtipos : [];
  const nps = dados?.nps || {};

  return (
    <PortalShell>
      {/* Cascata de entrada — mesmo padrão de /inicio e /rs. */}
      <style>{`
        @keyframes dashCascade { from { opacity: 0; transform: translateY(10px); } to { opacity: 1; transform: translateY(0); } }
        .dash-cascade { opacity: 0; }
        .dash-cascade.dash-play { animation: dashCascade .5s cubic-bezier(.16,1,.3,1) forwards; }
        @media (prefers-reduced-motion: reduce) {
          .dash-cascade, .dash-cascade.dash-play { animation: none !important; opacity: 1 !important; transform: none !important; }
        }
      `}</style>

      {loading ? (
        <div style={loadingBox}>Carregando o dashboard...</div>
      ) : erro ? (
        <div style={errorBox}>{erro}</div>
      ) : (
        <div style={{ display: "grid", gap: 18 }}>
          <PageHero
            eyebrow="Painel analítico"
            title="Filtre, compare e encontre com mais clareza onde a gestão precisa agir."
            subtitle="Aqui a ideia é sair da visão geral."
            stats={[
              { label: "turmas no recorte", value: fmt(kpis.treinamentos || 0) },
              { label: "presença consolidada (por pessoa)", value: `${fmt(kpis.taxa_presenca || 0)}%` },
              { label: "execução do recorte", value: `${fmt(kpis.taxa_execucao_diaria || 0)}%` },
            ]}
          />

          <div className={`dash-cascade ${revelado ? "dash-play" : ""}`}>
            <FaroisAcionaveis alertas={alertas} alertasProntos={alertasProntos} radar={radar} jornadas={jornadasProgresso} mpt={mptResumo} onAbrirTurma={abrirDrillDown} />
          </div>

          <RadarResumoCard dados={radar} />

          <SectionCard
            title="Filtros do painel"
            subtitle="Escolha o recorte que faz mais sentido para a sua leitura e refine a análise sem perder contexto."
            action={
              <button
                style={buttonSecondary}
                onClick={() => setFilters(FILTROS_VAZIOS)}
                disabled={!Object.values(filters).some(Boolean)}
              >
                Limpar filtros
              </button>
            }
          >
            <div style={atalhosRow} role="group" aria-label="Atalhos de período">
              <span style={atalhosLabel}>Período</span>
              {ATALHOS_PERIODO.map((a) => {
                const ativo = atalhoAtivo(filters) === a.key;
                return (
                  <button
                    key={a.key}
                    type="button"
                    aria-pressed={ativo}
                    style={ativo ? atalhoAtivoStyle : atalhoStyle}
                    onClick={() => setFilters((prev) => ({ ...prev, ...(ativo ? { data_inicio: "", data_fim: "" } : periodoDoAtalho(a.key)) }))}
                  >
                    {a.label}
                  </button>
                );
              })}
            </div>

            <div style={filtersGrid}>
              <label style={fieldLabel}>
                Cliente
                <select style={inputStyle} value={filters.cliente} onChange={(e) => setFilters((prev) => ({ ...prev, cliente: e.target.value }))}>
                  <option value="">Todos</option>
                  {clienteOptions.map((item) => (
                    <option key={item} value={item}>{item}</option>
                  ))}
                </select>
              </label>

              <label style={fieldLabel}>
                Instrutor
                <select style={inputStyle} value={filters.instrutor} onChange={(e) => setFilters((prev) => ({ ...prev, instrutor: e.target.value }))}>
                  <option value="">Todos</option>
                  {instrutorOptions.map((item) => (
                    <option key={item} value={item}>{item}</option>
                  ))}
                </select>
              </label>

              <label style={fieldLabel}>
                Supervisor
                <select style={inputStyle} value={filters.supervisor} onChange={(e) => setFilters((prev) => ({ ...prev, supervisor: e.target.value }))}>
                  <option value="">Todos</option>
                  {supervisorOptions.map((item) => (
                    <option key={item} value={item}>{item}</option>
                  ))}
                </select>
              </label>

              <label style={fieldLabel}>
                Status
                <select style={inputStyle} value={filters.status} onChange={(e) => setFilters((prev) => ({ ...prev, status: e.target.value }))}>
                  <option value="">Todos</option>
                  {statusOptions.map((item) => (
                    <option key={item.value} value={item.value}>{item.label}</option>
                  ))}
                </select>
              </label>

              <label style={fieldLabel}>
                Modalidade
                <select style={inputStyle} value={filters.modalidade} onChange={(e) => setFilters((prev) => ({ ...prev, modalidade: e.target.value }))}>
                  <option value="">Todas</option>
                  {modalidadeOptions.map((item) => (
                    <option key={item.value} value={item.value}>{item.label}</option>
                  ))}
                </select>
              </label>

              <label style={fieldLabel}>
                Subtipo
                <select style={inputStyle} value={filters.subtipo} onChange={(e) => setFilters((prev) => ({ ...prev, subtipo: e.target.value }))}>
                  <option value="">Todos</option>
                  {subtipoOptions.map((item) => (
                    <option key={item} value={item}>{item}</option>
                  ))}
                  {filters.subtipo && !subtipoOptions.includes(filters.subtipo) && <option value={filters.subtipo}>{filters.subtipo}</option>}
                </select>
              </label>

              <label style={fieldLabel}>
                De
                <input type="date" style={inputStyle} value={filters.data_inicio} onChange={(e) => setFilters((prev) => ({ ...prev, data_inicio: e.target.value }))} />
              </label>

              <label style={fieldLabel}>
                Até
                <input type="date" style={inputStyle} value={filters.data_fim} onChange={(e) => setFilters((prev) => ({ ...prev, data_fim: e.target.value }))} />
              </label>
            </div>
          </SectionCard>

          <GroupHeader title="Visão geral" />
          <div className={`dash-cascade ${revelado ? "dash-play" : ""}`} style={kpiGrid}>
            <StatCard title="Turmas" value={<ContadorAnimado valor={kpis.treinamentos} revelado={revelado} />} subtitle="Base no recorte" accent={chart.blue} />
            <StatCard title="Matrículas previstas" value={<ContadorAnimado valor={kpis.participantes_previstos} revelado={revelado} />} subtitle="Capacidade cadastrada" accent={chart.cyan} />
            <StatCard title="Matrículas confirmadas" value={<ContadorAnimado valor={kpis.treinados} revelado={revelado} />} subtitle="Soma por turma (a mesma pessoa conta em cada turma)" accent={colors.primary} />
            <StatCard title="Presença (por pessoa)" value={<ContadorAnimado valor={kpis.taxa_presenca} sufixo="%" revelado={revelado} />} subtitle="Presentes ÷ (presentes + ausentes)" accent={colors.success} />
            <StatCard title="Pendências" value={<ContadorAnimado valor={kpis.pendentes} revelado={revelado} />} subtitle="Ainda em aberto" accent={colors.warning} />
            <StatCard title="Execução" value={<ContadorAnimado valor={kpis.taxa_execucao_diaria} sufixo="%" revelado={revelado} />} subtitle="Base já registrada" accent={chart.purple} />
            <StatCard title="Chamada concluída" value={<ContadorAnimado valor={kpis.taxa_conclusao_chamada} sufixo="%" revelado={revelado} />} subtitle="Dias de chamada já registrados" accent={chart.teal} />
            <StatCard title="Gap de participantes" value={<ContadorAnimado valor={kpis.gap_previstos_vs_treinados} revelado={revelado} />} subtitle="Previstos ainda sem chamada" accent={colors.warning} />
            {/* decimais=1: media_nps/media_qualidade/media_prova vêm do backend
               como ROUND(AVG(...), 1) — sem isso a nota terminaria a animação
               arredondada pra inteiro (8,5 virando "9"). */}
            {nps.total_avaliacoes > 0 && (
              <>
                <StatCard title="NPS médio (nota 0 a 10)" value={nps.media_nps > 0 ? <ContadorAnimado valor={nps.media_nps} decimais={1} revelado={revelado} /> : "—"} subtitle={`${fmt(nps.total_avaliacoes)} avaliação(ões)`} accent={chart.pink} />
                <StatCard title="Qualidade" value={nps.media_qualidade > 0 ? <ContadorAnimado valor={nps.media_qualidade} decimais={1} revelado={revelado} /> : "—"} subtitle="Nota média qualidade" accent={chart.orange} />
                {nps.media_prova > 0 && (
                  <StatCard title="Prova" value={<ContadorAnimado valor={nps.media_prova} decimais={1} revelado={revelado} />} subtitle="Nota média prova" accent={chart.teal} />
                )}
              </>
            )}
          </div>

          {jornadasProgresso && (jornadasProgresso.jornadas || []).length > 0 && (
            <div id="jornadas" style={{ display: "grid", gap: 18, scrollMarginTop: 16 }}>
              <GroupHeader title="Jornadas de desenvolvimento" subtitle="Quantos participantes concluíram, quantos seguem em andamento e quem está abaixo da presença mínima. Só números; o detalhe por pessoa fica com a Metodologia." />
              <SectionCard title="Progresso dos participantes" subtitle="Mesma conta da grade de presença das jornadas. Não muda com os filtros acima.">
                <ProgressoJornadas dados={jornadasProgresso} compacto />
              </SectionCard>
            </div>
          )}

          <GroupHeader title="Equipe" subtitle="Capacidade e desempenho de quem está ministrando as turmas." />
          <SectionCard
            title="Capacidade da equipe (CH por instrutor)"
            subtitle={`Calculado automaticamente a partir das turmas e do cronograma já registrados${filters.cliente ? ` — recorte: ${filters.cliente}` : " — todas as operações"}. Nenhum lançamento manual extra para o time.`}
            action={<a href="/capacidade" style={linkBotao}>Ver detalhamento completo →</a>}
          >
            {capacidadeErro ? (
              <div style={emptyState}>{capacidadeErro}</div>
            ) : !capacidade ? (
              <div style={emptyState}>Carregando capacidade da equipe...</div>
            ) : (
              <div style={{ display: "grid", gap: 14 }}>
                <div className={`dash-cascade ${revelado ? "dash-play" : ""}`} style={kpiGrid}>
                  {/* decimais=2 nas horas e 1 na ocupação: mesmos campos de
                     /capacidade (hc_*_periodo e capacidade_nominal_periodo saem
                     com até 2 casas, ocupacao_time_pct com 1) — sem isso o
                     contador arredondava o valor exibido, não só a forma. */}
                  <StatCard
                    title={`CH programada (${rotuloPeriodoCapacidade})`}
                    value={<ContadorAnimado valor={capacidade.indicadores?.hc_programado_periodo} decimais={2} sufixo="h" revelado={revelado} />}
                    subtitle="Turmas + cronograma planejados"
                    accent={chart.cyan}
                  />
                  <StatCard
                    title={`CH realizada (${rotuloPeriodoCapacidade})`}
                    value={<ContadorAnimado valor={capacidade.indicadores?.hc_realizado_periodo} decimais={2} sufixo="h" revelado={revelado} />}
                    subtitle={capacidade.indicadores?.aderencia_geral_pct != null ? `Aderência ${fmt(capacidade.indicadores.aderencia_geral_pct)}%` : "Sem base de comparação"}
                    accent={colors.primary}
                  />
                  <StatCard
                    title="Ocupação (instrutores com meta)"
                    value={capacidade.indicadores?.ocupacao_time_pct != null ? <ContadorAnimado valor={capacidade.indicadores.ocupacao_time_pct} decimais={1} sufixo="%" revelado={revelado} /> : "—"}
                    subtitle={`Só quem tem meta: ${fmt(capacidade.indicadores?.instrutores_com_meta || 0)} de ${fmt(capacidade.indicadores?.instrutores_total || 0)} instrutores`}
                    accent={colors.success}
                  />
                  <StatCard
                    title="Capacidade nominal (instrutores com meta)"
                    value={<ContadorAnimado valor={capacidade.indicadores?.capacidade_nominal_periodo} decimais={2} sufixo="h" revelado={revelado} />}
                    subtitle="Soma das metas cadastradas; não inclui instrutores sem meta"
                    accent={chart.orange}
                  />
                </div>

                {capacidadeAlertas.length > 0 ? (
                  <div>
                    <div style={{ fontSize: 12.5, fontWeight: 800, color: "#64748b", textTransform: "uppercase", letterSpacing: ".04em", marginBottom: 8 }}>
                      Instrutores fora da faixa saudável este mês
                    </div>
                    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 10 }}>
                      {capacidadeAlertas.slice(0, 6).map((item) => (
                        <a key={item.instrutor} href="/capacidade" style={{ ...listRow, textDecoration: "none" }}>
                          <div>
                            <div style={rowTitle}>{item.instrutor}</div>
                            <div style={rowMeta}>{item.status === "sobrecarga" ? "Sobrecarga" : item.status === "atencao" ? "Atenção" : "Ociosidade"} no mês corrente</div>
                          </div>
                          <div style={{ ...pill, ...getBadgeStyleByTax(item.ocupacao_pct) }}>{item.status_emoji} {fmt(item.ocupacao_pct)}%</div>
                        </a>
                      ))}
                    </div>
                  </div>
                ) : (
                  <div style={{ borderRadius: 16, border: `1px solid ${colors.border}`, background: colors.successLight, padding: "12px 16px", fontSize: 13, color: colors.successText, fontWeight: 600 }}>
                    ✅ Nenhum instrutor com meta cadastrada está fora da faixa saudável este mês.{Number(capacidade.indicadores?.instrutores_sem_meta || 0) > 0 ? ` (${fmt(capacidade.indicadores.instrutores_sem_meta)} instrutor(es) sem meta não entram nesta conta.)` : ""}
                  </div>
                )}

                {capacidadeRanking.length > 0 && (
                  <div>
                    <div style={{ fontSize: 12.5, fontWeight: 800, color: "#64748b", textTransform: "uppercase", letterSpacing: ".04em", marginBottom: 8 }}>
                      Top instrutores por CH realizada (mês corrente)
                    </div>
                    <BarraHorizontal
                      dados={capacidadeRanking}
                      labelKey="instrutor"
                      valueKey="horas_realizadas"
                      sufixo="h"
                      cor={colors.primary}
                      maxItens={3}
                      revelado={revelado}
                      subtitulo={(d) => `${fmt(d.pct_capacidade)}% da capacidade do mês`}
                    />
                  </div>
                )}
              </div>
            )}
          </SectionCard>

          <SectionCard
            title="Desempenho dos instrutores (frequência e NPS)"
            subtitle="Índice geral, frequência e NPS do mês corrente — o mesmo scorecard que cada instrutor já vê em 'Meu Desempenho'."
            action={<a href="/capacidade?aba=instrutor" style={linkBotao}>Ver scorecard completo →</a>}
          >
            {desempenhoErro ? (
              <div style={emptyState}>{desempenhoErro}</div>
            ) : !desempenhoResumo ? (
              <div style={emptyState}>Carregando desempenho dos instrutores...</div>
            ) : desempenhoResumo.instrutores_considerados === 0 ? (
              <div style={emptyState}>Nenhum instrutor com atividade registrada este mês ainda.</div>
            ) : (
              <div style={{ display: "grid", gap: 14 }}>
                <div className={`dash-cascade ${revelado ? "dash-play" : ""}`} style={kpiGrid}>
                  <StatCard title="Instrutores considerados" value={<ContadorAnimado valor={desempenhoResumo.instrutores_considerados} revelado={revelado} />} subtitle="Com atividade no mês" accent={chart.cyan} />
                  {/* decimais=1: estas três médias vêm do backend já com 1 casa
                     decimal (ex.: índice 87,3 · NPS -14,5) — sem isso o contador
                     arredondava pra inteiro ao terminar de animar, trocando o
                     dado exibido, não só a forma (achado ao revisar Indicadores/
                     Capacidade, que tinham o mesmo padrão de dado). */}
                  <StatCard title="Índice geral médio" value={desempenhoResumo.indice_geral_medio != null ? <ContadorAnimado valor={desempenhoResumo.indice_geral_medio} decimais={1} revelado={revelado} /> : "—"} subtitle="100% frequência" accent={colors.primary} />
                  <StatCard title="Frequência média" value={<ContadorAnimado valor={desempenhoResumo.frequencia_media} decimais={1} sufixo="%" revelado={revelado} />} subtitle="Média do time" accent={colors.success} />
                  <StatCard title="NPS médio" value={desempenhoResumo.nps_media != null ? <ContadorAnimado valor={desempenhoResumo.nps_media} decimais={1} revelado={revelado} /> : "—"} subtitle="Média do time" accent={chart.pink} />
                </div>

                {desempenhoResumo.fora_faixa_saudavel.length > 0 ? (
                  <div>
                    <div style={{ fontSize: 12.5, fontWeight: 800, color: "#64748b", textTransform: "uppercase", letterSpacing: ".04em", marginBottom: 8 }}>
                      Instrutores fora da faixa saudável este mês
                    </div>
                    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 10 }}>
                      {desempenhoResumo.fora_faixa_saudavel.slice(0, 6).map((item) => (
                        <a key={item.instrutor} href="/capacidade?aba=instrutor" style={{ ...listRow, textDecoration: "none" }}>
                          <div>
                            <div style={rowTitle}>{item.instrutor}</div>
                            <div style={rowMeta}>{item.motivo}</div>
                          </div>
                          <div style={{ ...pill, ...(item.status === "critico" ? { background: colors.dangerLight, color: colors.dangerText, border: "1px solid #fca5a5" } : { background: colors.warningLight, color: colors.warningText, border: "1px solid #fcd34d" }) }}>
                            {item.status_emoji}
                          </div>
                        </a>
                      ))}
                    </div>
                  </div>
                ) : (
                  <div style={{ borderRadius: 16, border: `1px solid ${colors.border}`, background: colors.successLight, padding: "12px 16px", fontSize: 13, color: colors.successText, fontWeight: 600 }}>
                    ✅ Todos os instrutores com atividade este mês estão na faixa saudável de frequência e NPS.
                  </div>
                )}
              </div>
            )}
          </SectionCard>

          <GroupHeader title="Leitura do dia" subtitle="O resumo automático e os sinais que ajudam a interpretar o cenário agora." />

          {resumoExecutivo?.texto && (
            <div className={`dash-cascade ${revelado ? "dash-play" : ""}`} style={{ animationDelay: ".02s" }}>
              <SectionCard
                title="Resumo executivo do dia"
                subtitle="Gerado automaticamente a partir da capacidade, do desempenho e das presenças — sem preenchimento manual."
              >
                <p style={resumoExecutivoText}>{resumoExecutivo.texto}</p>
              </SectionCard>
            </div>
          )}

          <div className={`dash-cascade ${revelado ? "dash-play" : ""}`} style={{ ...twoColumns, animationDelay: ".05s" }}>
            <SectionCard title="Leitura gerencial" subtitle="Sinais que te ajudam a interpretar o cenário com mais rapidez.">
              <div style={summaryList}>
                {narrativa.map((item) => (
                  <div key={item} style={summaryItem}>{item}</div>
                ))}
              </div>
            </SectionCard>

            <SectionCard title="Sinais do recorte" subtitle="O que mais vale sua energia dentro dos filtros escolhidos acima.">
              <div style={farolList}>
                {farois.map((item) => (
                  <div key={item.title} style={farolItem(item.tone)}>
                    <div style={farolTitle}>{item.title}</div>
                    <div style={farolText}>{item.text}</div>
                    {item.acao && (
                      item.acao.href ? (
                        <a href={item.acao.href} style={sinalAcao}>{item.acao.label} →</a>
                      ) : (
                        <button type="button" style={{ ...sinalAcao, background: "none", cursor: "pointer", padding: 0, border: "none" }} onClick={item.acao.onClick}>{item.acao.label} →</button>
                      )
                    )}
                  </div>
                ))}
              </div>
            </SectionCard>
          </div>

          <GroupHeader title="Comparativos" subtitle="Onde a operação está mais firme e onde precisa de suporte." />
          <div className={`dash-cascade ${revelado ? "dash-play" : ""}`} style={{ ...twoColumns, animationDelay: ".1s" }}>
            <SectionCard title="Saúde por cliente" subtitle="Ajuda a comparar rapidamente onde a operação está mais firme e onde precisa de suporte.">
              {presencaPorCliente.length ? (
                <BarraHorizontal
                  dados={presencaPorCliente}
                  labelKey="cliente"
                  valueKey="taxa_presenca"
                  sufixo="%"
                  maxValor={100}
                  maxItens={10}
                  corPorItem={(d) => corPorPresenca(d.taxa_presenca)}
                  subtitulo={(d) => `${fmt(d.total_treinados)} base · ${fmt(d.presentes)} presentes · ${fmt(d.pendentes)} pendentes`}
                  revelado={revelado}
                />
              ) : <div style={emptyState}>Nenhum dado por cliente apareceu nesse recorte.</div>}
            </SectionCard>

            <SectionCard title="Instrutores no recorte" subtitle="Uma leitura simples de produtividade e presença.">
              {rankingInstrutores.length ? (
                <BarraHorizontal
                  dados={rankingInstrutores}
                  labelKey="instrutor"
                  valueKey="taxa_presenca"
                  sufixo="%"
                  maxValor={100}
                  maxItens={10}
                  corPorItem={(d) => corPorPresenca(d.taxa_presenca)}
                  subtitulo={(d) => `${fmt(d.total_turmas)} turma(s) · ${fmt(d.total_treinados)} base · ${fmt(d.presentes)} presentes`}
                  revelado={revelado}
                />
              ) : <div style={emptyState}>Nenhum dado de instrutor apareceu nesse recorte.</div>}
            </SectionCard>
          </div>

          <SectionCard
            title="Turmas recentes"
            subtitle="As últimas turmas. O Excel exporta o recorte completo, não só as exibidas aqui."
            action={
              <button style={buttonSecondary} onClick={handleExportar} disabled={exportando}>
                {exportando ? "Exportando..." : "Exportar Excel"}
              </button>
            }
          >
            {ultimasTurmas.length ? (
              <div style={cardsGrid}>
                {ultimasTurmas.map((item) => (
                  <article
                    key={item.id}
                    style={turmaCard}
                    onClick={() => abrirDrillDown(item)}
                    title="Clique para ver a frequência por pessoa"
                  >
                    <div style={turmaCardTop}>
                      <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
                        <div style={turmaCardMark}>{String(item.cliente || "T").slice(0, 1).toUpperCase()}</div>
                        <div style={{ minWidth: 0 }}>
                          <div style={turmaCardClient}>{item.cliente || "Sem cliente"}</div>
                          <h4 style={turmaCardTitle}>{item.tema || "-"}</h4>
                        </div>
                      </div>
                      {item.taxa_presenca > 0 ? (
                        <span style={{ ...getBadgeStyleByTax(item.taxa_presenca), ...turmaCardBadge }}>{item.taxa_presenca}%</span>
                      ) : (
                        <span style={turmaCardBadgeNeutro}>—</span>
                      )}
                    </div>

                    <div style={turmaCardMetrics}>
                      <div><span style={turmaCardMetricLabel}>Instrutor</span><strong>{item.instrutor || "-"}</strong></div>
                      <div><span style={turmaCardMetricLabel}>Modalidade</span><strong>{parseModalidade(item.descricao, item.modalidade)}</strong></div>
                      <div><span style={turmaCardMetricLabel}>Status</span><strong>{item.status_canonico || "—"}</strong></div>
                      <div><span style={turmaCardMetricLabel}>Data</span><strong>{formatDate(item.data || item.data_inicio)}</strong></div>
                    </div>

                    <div style={turmaCardFooter}>
                      <span>{fmt(item.base_ativa || item.treinados || 0)} na base</span>
                      <span>{fmt(item.presentes || 0)} presentes</span>
                      <span>{fmt(item.pendentes || 0)} pendentes</span>
                    </div>
                  </article>
                ))}
              </div>
            ) : (
              <div style={emptyState}>Não apareceu nenhuma turma nesse recorte.</div>
            )}
          </SectionCard>
        </div>
      )}

      {drillDown && (
        <div
          onClick={() => setDrillDown(null)}
          style={{ position: "fixed", inset: 0, background: "rgba(15,23,42,0.45)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 50, padding: 20 }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{ background: "#fff", borderRadius: 16, padding: 22, maxWidth: 520, width: "100%", maxHeight: "80vh", overflowY: "auto" }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 12 }}>
              <div>
                <p style={{ margin: 0, fontSize: 12, color: "#64748b" }}>Frequência por pessoa</p>
                <p style={{ margin: "2px 0 0", fontSize: 16, fontWeight: 800, color: "#0f172a" }}>{drillDown.turma?.tema || "Turma"}</p>
              </div>
              <button onClick={() => setDrillDown(null)} style={{ border: "none", background: "none", fontSize: 18, cursor: "pointer", color: "#64748b" }}>✕</button>
            </div>

            {drillDown.loading && <p style={{ fontSize: 13, color: "#64748b" }}>Carregando...</p>}
            {drillDown.erro && <p style={{ fontSize: 13, color: "#b91c1c" }}>{drillDown.erro}</p>}
            {!drillDown.loading && !drillDown.erro && drillDown.itens.length === 0 && (
              <p style={{ fontSize: 13, color: "#94a3b8" }}>Sem dados de frequência individual para esta turma ainda.</p>
            )}

            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {drillDown.itens.map((pessoa, idx) => (
                <div key={idx} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "10px 12px", borderRadius: 10, border: "1px solid #eef2f7" }}>
                  <div>
                    <p style={{ margin: 0, fontSize: 13, fontWeight: 600, color: "#0f172a" }}>{pessoa.treinando_nome}</p>
                    <p style={{ margin: "2px 0 0", fontSize: 11, color: "#94a3b8" }}>{pessoa.presentes} presentes · {pessoa.ausentes} ausentes · {pessoa.justificados} justificados</p>
                  </div>
                  <span style={{
                    fontSize: 12, fontWeight: 700, borderRadius: 999, padding: "4px 10px",
                    background: pessoa.frequencia_percentual >= 90 ? colors.successLight : pessoa.frequencia_percentual >= 75 ? colors.warningLight : colors.dangerLight,
                    color: pessoa.frequencia_percentual >= 90 ? colors.successText : pessoa.frequencia_percentual >= 75 ? colors.warningText : colors.dangerText,
                  }}>
                    {pessoa.frequencia_percentual}%
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </PortalShell>
  );
}

const loadingBox = { background: "#ffffff", border: "1px solid #e2e8f0", borderRadius: 18, padding: 18, color: "#475569", fontWeight: 700 };
const errorBox = { background: "#fef2f2", border: "1px solid #fecaca", color: "#b91c1c", borderRadius: 18, padding: 16, fontWeight: 700 };
const heroWrap = { display: "grid", gridTemplateColumns: "1.45fr .9fr", gap: 16 };
const heroMain = { background: "linear-gradient(135deg, #0f172a 0%, #1d4ed8 100%)", borderRadius: 24, padding: 24, color: "#ffffff", boxShadow: "0 14px 30px rgba(29, 78, 216, 0.18)" };
const heroBadge = { display: "inline-block", padding: "6px 10px", borderRadius: 999, background: "rgba(255,255,255,.14)", fontSize: 12, fontWeight: 800, letterSpacing: ".05em", textTransform: "uppercase" };
const heroTitle = { fontSize: 30, lineHeight: 1.15, margin: "12px 0 10px" };
const heroText = { color: "#dbeafe", lineHeight: 1.7, margin: 0 };
const heroMiniGrid = { display: "grid", gap: 12 };
const heroMiniCard = { background: "#ffffff", border: "1px solid #e2e8f0", borderRadius: 18, padding: 18, display: "grid", gap: 4, boxShadow: "0 10px 24px rgba(15,23,42,.05)" };
// Bugfix (16/09/2026): os campos de filtro "estouravam" a coluna do grid em
// telas menores — faltava boxSizing: border-box, então padding+border eram
// somados por cima dos 100% de largura (mesmo padrão já correto em
// treinamentos/page.js). Aproveitado pra trocar as 3 colunas fixas por
// auto-fit/minmax (mesmo padrão do kpiGrid abaixo), que se adapta melhor no
// mobile em vez de espremer 3 campos numa tela estreita.
const filtersGrid = { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 12 };
const fieldLabel = { display: "grid", gap: 6, color: "#334155", fontSize: 13, fontWeight: 700 };
const inputStyle = { width: "100%", boxSizing: "border-box", border: "1px solid #cbd5e1", borderRadius: 12, padding: "10px 12px", background: "#fff", color: "#0f172a" };
const buttonSecondary = { border: "1px solid #cbd5e1", background: "#fff", color: "#0f172a", borderRadius: 12, padding: "10px 14px", fontWeight: 700, cursor: "pointer" };
const linkBotao = { border: "1px solid #cbd5e1", background: "#fff", color: "#1d4ed8", borderRadius: 12, padding: "10px 14px", fontWeight: 700, textDecoration: "none", fontSize: 13, whiteSpace: "nowrap" };
const kpiGrid = { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 14 };
const twoColumns = { display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16 };
const resumoExecutivoText = { margin: 0, padding: "14px 16px", borderRadius: 16, background: "#eff6ff", border: "1px solid #bfdbfe", color: "#1e3a8a", lineHeight: 1.7, fontSize: 14 };
const summaryList = { display: "grid", gap: 10 };
const summaryItem = { padding: "14px 16px", borderRadius: 16, background: "#f8fafc", border: "1px solid #e2e8f0", color: "#334155", lineHeight: 1.6 };
const farolList = { display: "grid", gap: 10 };
function farolItem(tone) {
  const map = {
    ok: { background: "#f0fdf4", border: "1px solid #bbf7d0" },
    attention: { background: "#fffbeb", border: "1px solid #fde68a" },
    danger: { background: "#fff1f2", border: "1px solid #fecaca" },
  };
  return { padding: "14px 16px", borderRadius: 16, ...(map[tone] || map.ok) };
}
const farolTitle = { fontWeight: 900, color: "#0f172a", marginBottom: 4 };
const farolText = { color: "#475569", lineHeight: 1.55 };
const listGrid = { display: "grid", gap: 10 };
const listRow = { display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, padding: "14px 16px", borderRadius: 16, border: "1px solid #e2e8f0", background: "#fff" };
const rowTitle = { fontWeight: 900, color: "#0f172a" };
const rowMeta = { marginTop: 4, color: "#64748b", fontSize: 13, lineHeight: 1.45 };
const pill = { display: "inline-flex", alignItems: "center", justifyContent: "center", padding: "6px 10px", borderRadius: 999, fontWeight: 800, fontSize: 12, whiteSpace: "nowrap" };
const emptyState = { padding: 18, borderRadius: 16, background: "#f8fafc", border: "1px dashed #cbd5e1", color: "#64748b" };

const groupHeader = { marginTop: 4 };
const groupHeaderTop = { display: "flex", alignItems: "center", gap: 10 };
const groupHeaderTitle = { fontSize: 12.5, fontWeight: 850, color: "#64748b", textTransform: "uppercase", letterSpacing: ".08em", whiteSpace: "nowrap" };
const groupHeaderLine = { flex: 1, height: 1, background: "#e2e8f0" };
const groupHeaderSubtitle = { margin: "3px 0 0", fontSize: 12.5, color: "#94a3b8" };

// "Turmas recentes" virou cartões (Pacote 3, redesign, 16/09/2026) — antes
// era uma tabela HTML de 10 colunas ("cara de planilha", como Ramon
// descreveu); segue a mesma linguagem visual de cartão já usada em
// Gestão de Turmas (treinamentos/page.js).
const cardsGrid = { display: "grid", gridTemplateColumns: "repeat(auto-fill,minmax(260px,1fr))", gap: 12 };
const turmaCard = { background: "#fff", border: "1px solid #e5e7eb", borderRadius: 16, padding: "14px 16px", boxShadow: "0 4px 14px rgba(15,23,42,.035)", cursor: "pointer" };
const turmaCardTop = { display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 10 };
const turmaCardMark = { width: 32, height: 32, borderRadius: 10, display: "grid", placeItems: "center", background: "#eef2ff", color: "#4338ca", fontWeight: 900, fontSize: 13, flexShrink: 0 };
const turmaCardClient = { fontSize: 10, fontWeight: 800, color: "#64748b", textTransform: "uppercase", letterSpacing: ".06em" };
const turmaCardTitle = { margin: "2px 0 0", fontSize: 14, color: "#0f172a", letterSpacing: "-.01em", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" };
const turmaCardBadge = { padding: "4px 9px", borderRadius: 999, fontSize: 11, fontWeight: 800, whiteSpace: "nowrap" };
const turmaCardBadgeNeutro = { ...{ padding: "4px 9px", borderRadius: 999, fontSize: 11, fontWeight: 700, whiteSpace: "nowrap" }, color: "#94a3b8", background: "#f1f5f9" };
const turmaCardMetrics = { display: "grid", gridTemplateColumns: "repeat(2,1fr)", gap: 8, marginTop: 12 };
const turmaCardMetricLabel = { display: "block", fontSize: 10, color: "#94a3b8", marginBottom: 2 };
const turmaCardFooter = { display: "flex", flexWrap: "wrap", gap: 10, marginTop: 12, paddingTop: 10, borderTop: "1px solid #f1f5f9", fontSize: 11, color: "#64748b" };

// ---------------------------------------------------------------------------
// Bloco de alertas — "o que precisa de atenção hoje", antes de qualquer
// filtro. A ideia é que o Dashboard avise, em vez de esperar você perguntar.
// As 3 fontes já existiam espalhadas no sistema (presenca-resumo e
// necessidades) — isso só junta num único lugar de leitura rápida.
// ---------------------------------------------------------------------------
// Faróis acionáveis (04/11/2026): cada farol é um cartão com o número, o motivo e
// um botão que abre a tela certa já filtrada. O Radar e as jornadas entram na
// MESMA lista — assim a mensagem de "tudo em dia" nunca contradiz um risco aberto,
// e ela só cita o que foi de fato conferido.
function FaroisAcionaveis({ alertas, alertasProntos, radar, jornadas, mpt, onAbrirTurma }) {
  const radarAbertos = Number(radar?.abertos || 0);
  const radarCriticos = Number(radar?.por_gravidade?.critica || 0);
  const tj = jornadas?.totais || {};
  const jornadasEmAlerta = Number(tj.jornadas_em_alerta || 0);

  const motivoJornadas = [
    tj.abaixo_do_minimo ? `${fmt(tj.abaixo_do_minimo)} participante(s) abaixo da presença mínima` : "",
    tj.reciclagem_vencida ? `${fmt(tj.reciclagem_vencida)} com reciclagem vencida` : "",
  ].filter(Boolean).join(" · ");

  // Comprovação MPT (Pacote 2): só conta subdivisão COM meta definida e farol amarelo/vermelho no ano corrente.
  // Agregado, sem nomes. Sem meta cadastrada não acende nada (o sistema não inventa número).
  const mptSubs = (mpt?.subdivisoes || []).filter((s) => s.meta_horas !== null && s.meta_horas !== undefined && (s.farol === "vermelho" || s.farol === "amarelo"));
  const mptPessoasAbaixo = mptSubs.reduce((a, s) => a + Number(s.abaixo || 0) + Number(s.sem_hora || 0), 0);
  const mptCritico = mptSubs.some((s) => s.farol === "vermelho");

  const cards = [
    {
      key: "criticas",
      numero: alertas.turmasCriticas.length,
      label: "Turmas críticas",
      motivo: "Presença muito abaixo do esperado em turma que já começou.",
      cor: colors.danger,
      itens: alertas.turmasCriticas,
      render: (t) => (
        <span key={t.id} onClick={() => onAbrirTurma(t)} style={alertaItemLink} title="Ver presença por pessoa">
          {t.tema} · {t.cliente} — {t.taxa_presenca}%
        </span>
      ),
      acao: { label: "Ver turmas críticas", href: "/presencas?classificacao=" + encodeURIComponent("Crítico") },
    },
    {
      key: "pendentes",
      numero: alertas.chamadasPendentes.length,
      label: "Chamadas pendentes",
      motivo: "A aula já passou e a chamada ainda não foi fechada.",
      cor: colors.warning,
      itens: alertas.chamadasPendentes,
      render: (t) => (
        <a key={t.id} href="/presencas?status=Chamada%20pendente" style={alertaItemLink}>
          {t.tema} · {t.cliente}
        </a>
      ),
      acao: { label: "Fechar chamadas", href: "/presencas?status=" + encodeURIComponent("Chamada pendente") },
    },
    {
      key: "necessidades",
      numero: alertas.necessidadesAtrasadas.length,
      label: "Necessidades atrasadas",
      motivo: "O prazo venceu e a necessidade ainda não foi atendida.",
      cor: chart.purple,
      itens: alertas.necessidadesAtrasadas,
      render: (n) => (
        <a key={n.id} href="/necessidades?status=atrasada" style={alertaItemLink}>
          {n.tema} · {n.cliente}
        </a>
      ),
      acao: { label: "Ver atrasadas", href: "/necessidades?status=atrasada" },
    },
    {
      key: "radar",
      numero: radarAbertos,
      label: "Riscos no Radar da semana",
      motivo: radarCriticos > 0 ? `${fmt(radarCriticos)} crítico(s) entre os riscos abertos.` : "Riscos de planejamento ainda sem tratamento.",
      cor: radarCriticos > 0 ? colors.danger : colors.warning,
      itens: [],
      acao: { label: "Abrir o Radar", href: "/radar" },
    },
    {
      key: "mpt",
      numero: mptSubs.length,
      label: "Subdivisões abaixo da meta MPT",
      motivo: `${fmt(mptPessoasAbaixo)} pessoa(s) ainda sem atingir a meta anual de horas. Meta interna de gestão, ano ${mpt?.ano ?? ""}.`,
      cor: mptCritico ? colors.danger : colors.warning,
      itens: [],
      acao: { label: "Ver Comprovação MPT", href: "/comprovacao-mpt" },
    },
    {
      key: "jornadas",
      numero: jornadasEmAlerta,
      label: "Jornadas em alerta",
      motivo: motivoJornadas || "Participantes fora da regra de presença.",
      cor: colors.danger,
      itens: [],
      acao: { label: "Ver jornadas", href: "#jornadas" },
    },
  ].filter((c) => c.numero > 0);

  if (!cards.length) {
    // só cita o que foi conferido de verdade (Radar e jornadas podem não estar disponíveis para o perfil).
    const conferidos = ["turmas críticas", "chamadas pendentes", "necessidades atrasadas"];
    if (radar) conferidos.push("riscos abertos no Radar");
    if (jornadas) conferidos.push("jornadas em alerta");
    if (mpt && (mpt.subdivisoes || []).some((s) => s.meta_horas !== null && s.meta_horas !== undefined)) conferidos.push("subdivisões abaixo da meta MPT");
    const texto = conferidos.length > 1 ? `${conferidos.slice(0, -1).join(", ")} nem ${conferidos[conferidos.length - 1]}` : conferidos[0];
    return (
      <div style={{ borderRadius: 16, border: `1px solid ${colors.border}`, background: colors.successLight, padding: "14px 18px", display: "flex", alignItems: "center", gap: 10 }}>
        <span style={{ fontSize: 18 }} aria-hidden="true">✅</span>
        <span style={{ fontSize: 13.5, color: colors.successText, fontWeight: 600 }}>
          {alertasProntos ? `Nada pedindo ação agora: sem ${texto}.` : "Conferindo o que pede ação agora..."}
        </span>
      </div>
    );
  }

  return (
    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(250px, 1fr))", gap: 12 }}>
      {cards.map((c) => (
        <div key={c.key} style={{ borderRadius: 16, border: `1px solid ${colors.border}`, borderLeft: `4px solid ${c.cor}`, background: "#fff", padding: "14px 16px", display: "flex", flexDirection: "column", gap: 8 }}>
          <div style={{ display: "flex", alignItems: "baseline", gap: 8 }}>
            <span style={{ fontSize: 26, fontWeight: 800, color: c.cor, lineHeight: 1 }}>{fmt(c.numero)}</span>
            <span style={{ fontSize: 13, fontWeight: 700, color: colors.textPrimary }}>{c.label}</span>
          </div>
          <div style={{ fontSize: 12.5, color: colors.textSecondary }}>{c.motivo}</div>
          {c.itens.length > 0 && (
            <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
              {c.itens.slice(0, 2).map(c.render)}
              {c.itens.length > 2 && <span style={{ fontSize: 11.5, color: colors.textMuted }}>+{c.itens.length - 2} outra(s)</span>}
            </div>
          )}
          <a href={c.acao.href} style={{ ...acaoFarolBotao, color: c.cor, borderColor: c.cor, marginTop: "auto" }}>{c.acao.label} →</a>
        </div>
      ))}
    </div>
  );
}

const alertaItemLink = {
  display: "block",
  fontSize: 12,
  color: "#475569",
  textDecoration: "none",
  cursor: "pointer",
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
};

const acaoFarolBotao = {
  display: "inline-block",
  alignSelf: "flex-start",
  border: "1.5px solid",
  borderRadius: 999,
  padding: "5px 14px",
  fontSize: 12.5,
  fontWeight: 800,
  textDecoration: "none",
  background: "#fff",
};

const atalhosRow = {
  display: "flex",
  alignItems: "center",
  gap: 8,
  flexWrap: "wrap",
  marginBottom: 14,
};

const atalhosLabel = {
  fontSize: 12.5,
  fontWeight: 800,
  color: "#64748b",
  textTransform: "uppercase",
  letterSpacing: ".04em",
  marginRight: 4,
};

const atalhoStyle = {
  padding: "6px 14px",
  borderRadius: 999,
  border: "1.5px solid #cbd5e1",
  background: "#fff",
  color: "#334155",
  fontSize: 13,
  fontWeight: 600,
  cursor: "pointer",
};

const atalhoAtivoStyle = {
  ...atalhoStyle,
  background: colors.primary,
  borderColor: colors.primary,
  color: "#fff",
  fontWeight: 800,
};

const sinalAcao = {
  display: "inline-block",
  marginTop: 6,
  fontSize: 12.5,
  fontWeight: 800,
  color: colors.primary,
  textDecoration: "none",
};
