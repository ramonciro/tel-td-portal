"use client";

import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { apiFetch, apiDownload, getStoredUser, hasSomeRole } from "../../services/api";
import { colors, chart } from "../../lib/theme";
import PortalShell from "../../components/PortalShell";
import PageHero from "../../components/PageHero";
import StatCard from "../../components/StatCard";

const EMPTY_FORM = {
  tema: "",
  cliente: "",
  necessidade_id: "",
  instrutor: "",
  supervisor: "",
  publico: "",
  carga_horaria: "",
  participantes: "",
  status: "planejado",
  data_inicio: "",
  data_fim: "",
  modalidade: "",
  descricao: "",
  // Pacote Salas/Assistente/CPF/Horas/Farol MPT (15/09/2026): o antigo
  // campo "Sala" (texto livre, virava uma tag dentro de `descricao`) foi
  // removido a pedido do Ramon — a reserva de sala abaixo (sala_id, contra
  // o catálogo global, com checagem de conflito de horário) o substitui.
  // hora_inicio/hora_fim alimentam o cálculo automático da carga horária
  // diária do cronograma (decisão 17/21). Reserva de sala só faz sentido
  // pra modalidade presencial — ver bloqueio em setField() para "online".
  hora_inicio: "",
  hora_fim: "",
  sala_id: "",
  sala_outro_local: "",
  subtipo: "",
  // RP de origem (27/10/2026): vem do R&S; qualquer subtipo desde 17/11/2026 (lista pelo cliente da turma).
  rp_id: "",
  // TBT (22/10/2026): instrutores adicionais da turma (o principal fica em `instrutor`)
  instrutores_adicionais: [],
};

// TBT (22/10/2026): a turma tem o instrutor principal (`instrutor`) e, às vezes,
// instrutores adicionais. "Minha turma" vale para os dois.
function nomesInstrutores(item) {
  const vistos = new Set();
  const out = [];
  for (const n of [item?.instrutor, ...(Array.isArray(item?.instrutores_adicionais) ? item.instrutores_adicionais : [])]) {
    const nome = String(n || "").trim();
    if (!nome || vistos.has(nome.toLowerCase())) continue;
    vistos.add(nome.toLowerCase());
    out.push(nome);
  }
  return out;
}

function ehDoInstrutor(item, nome) {
  const alvo = String(nome || "").trim().toLowerCase();
  return !!alvo && nomesInstrutores(item).some((n) => n.toLowerCase() === alvo);
}

function fmt(n) {
  return new Intl.NumberFormat("pt-BR").format(Number(n || 0));
}

function parseHoras(value) {
  if (value === null || value === undefined || value === "") return 0;
  const text = String(value).replace(",", ".").trim();
  const match = text.match(/(\d+(\.\d+)?)/);
  return match ? Number(match[1]) || 0 : 0;
}

function parseDateOnly(value) {
  if (!value) return null;
  const text = String(value).slice(0, 10);
  const parts = text.split("-");
  if (parts.length === 3) {
    const [ano, mes, dia] = parts.map(Number);
    const date = new Date(ano, mes - 1, dia);
    date.setHours(0, 0, 0, 0);
    return Number.isNaN(date.getTime()) ? null : date;
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  date.setHours(0, 0, 0, 0);
  return date;
}

function formatDate(value) {
  if (!value) return "—";
  const text = String(value).slice(0, 10);
  const parts = text.split("-");
  return parts.length === 3 ? `${parts[2]}/${parts[1]}/${parts[0]}` : String(value);
}

function normalizeStatus(status) {
  const key = String(status || "").trim().toLowerCase();
  if (["concluido", "concluída", "concluida", "finalizado", "finalizada"].includes(key)) return "concluido";
  if (["em_andamento", "em andamento", "andamento", "ativo", "ativa"].includes(key)) return "em_andamento";
  if (["cancelada", "cancelado"].includes(key)) return "cancelada";
  return "planejado";
}

function getStatus(item) {
  const current = normalizeStatus(item?.status);
  if (current === "cancelada" || current === "concluido") return current;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const inicio = parseDateOnly(item?.data_inicio || item?.data);
  const fim = parseDateOnly(item?.data_fim);
  if (fim && fim < today) return "concluido";
  if (inicio && inicio <= today) return "em_andamento";
  return current;
}

const STATUS = {
  planejado: { label: "Planejada", icon: "◷", bg: "#eef2ff", color: "#4338ca" },
  em_andamento: { label: "Em andamento", icon: "●", bg: "#ecfdf5", color: "#047857" },
  concluido: { label: "Concluída", icon: "✓", bg: "#f0fdf4", color: "#15803d" },
  cancelada: { label: "Cancelada", icon: "×", bg: "#fef2f2", color: "#b91c1c" },
};

function parseClientes(value) {
  if (!value) return [];
  return String(value).split(",").map((x) => x.trim()).filter(Boolean);
}

function isGlobalUser(cliente) {
  return parseClientes(cliente).some((x) => x.toLowerCase() === "global");
}

function temClienteEmComum(a, b) {
  const A = parseClientes(a).map((x) => x.toLowerCase());
  const B = parseClientes(b).map((x) => x.toLowerCase());
  if (A.includes("global") || B.includes("global")) return true;
  return A.some((x) => B.includes(x));
}

function usuarioLabel(user) {
  const clientes = parseClientes(user.cliente);
  if (!clientes.length) return user.nome;
  if (clientes.length === 1) return `${user.nome} • ${clientes[0]}`;
  if (isGlobalUser(user.cliente)) return `${user.nome} • Global`;
  return `${user.nome} • ${clientes.length} operações`;
}

function parseMetadata(descricao, coluna) {
  const text = String(descricao || "");
  // A coluna `modalidade` da turma é a fonte; a marcação [modalidade:x] na descrição é só reserva (turma sem coluna preenchida).
  const daColuna = String(coluna || "").trim().toLowerCase();
  const daTag = (text.match(/\[modalidade:([^\]]+)\]/i)?.[1]?.trim() || "").toLowerCase();
  return {
    modalidade: ["online", "presencial"].includes(daColuna) ? daColuna : ["online", "presencial"].includes(daTag) ? daTag : "",
    // O campo "Sala" (texto livre) foi removido do formulário (a reserva de
    // sala real substituiu ele), mas turma antiga pode ainda ter a tag
    // [sala:...] salva em `descricao` — continuamos removendo a tag daqui
    // pra ela não aparecer crua em Observações; o valor em si não é mais
    // usado em lugar nenhum e some de vez na próxima vez que a turma for
    // salva.
    descricao: text.replace(/\[modalidade:[^\]]+\]\s*/gi, "").replace(/\[sala:[^\]]*\]\s*/gi, "").trim(),
  };
}

function buildDescricao(form) {
  const parts = [];
  if (form.modalidade) parts.push(`[modalidade:${form.modalidade}]`);
  if (form.descricao) parts.push(String(form.descricao).trim());
  return parts.join(" ").trim();
}

function normalizeNecessidades(data) {
  if (Array.isArray(data)) return data;
  return Array.isArray(data?.itens) ? data.itens : [];
}

function Modal({ children, onClose, title, subtitle }) {
  useEffect(() => {
    const onKey = (event) => event.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = previous;
    };
  }, [onClose]);

  return (
    <div style={modalBackdrop} onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div style={modalBox} role="dialog" aria-modal="true">
        <div style={modalHeader}>
          <div>
            <div style={modalEyebrow}>Portal T&D · Turmas</div>
            <h2 style={modalTitle}>{title}</h2>
            {subtitle && <p style={modalSubtitle}>{subtitle}</p>}
          </div>
          <button type="button" onClick={onClose} style={closeButton} aria-label="Fechar">×</button>
        </div>
        {children}
      </div>
    </div>
  );
}

function Field({ label, required, children, hint, error }) {
  return (
    <label style={fieldWrap}>
      <span style={fieldLabel}>{label} {required && <b style={{ color: "#dc2626" }}>*</b>}</span>
      {children}
      {hint && !error && <span style={fieldHint}>{hint}</span>}
      {error && <span style={fieldError}>{error}</span>}
    </label>
  );
}

// Blocos do formulário de turma (Pacote 3, 16/09/2026): os mesmos 18 campos
// de sempre, só reorganizados em 3 seções — Identificação → Cronograma/Local
// → Classificação/observações — para reduzir a sensação de formulário longo.
// Nenhum campo foi removido.
function FormSection({ step, title, hint, children }) {
  return (
    <section style={formSection}>
      <div style={formSectionHeader}>
        <span style={formSectionBadge}>{step}</span>
        <div>
          <h3 style={formSectionTitle}>{title}</h3>
          {hint && <p style={formSectionHint}>{hint}</p>}
        </div>
      </div>
      <div style={formGrid}>{children}</div>
    </section>
  );
}

function Input({ value, onChange, ...props }) {
  return <input {...props} value={value ?? ""} onChange={onChange} style={inputStyle} />;
}

function Select({ value, onChange, options, placeholder, ...props }) {
  return (
    <select {...props} value={value ?? ""} onChange={onChange} style={inputStyle}>
      <option value="">{placeholder || "Selecione..."}</option>
      {options.map((option) => <option key={option.value} value={option.value} disabled={option.disabled || undefined}>{option.label}</option>)}
    </select>
  );
}

function TurmaCard({ item, necessidade, resumo, salaNome, sala, canEdit, canDelete, onEdit, onDelete, selectMode, selected, onToggleSelect }) {
  // /presenca-resumo (status_turma) tem mais estados do que esta tela usa
  // ("Chamada pendente", "Sem cronograma", "Sem treinandos" — ver
  // presencas/page.js, que trata os 7 estados). Desde que toda turma nova
  // já nasce com cronograma (decisão "cronograma sempre"), "Chamada
  // pendente" passou a aparecer bem mais cedo — inclusive para turma futura
  // que só ainda não teve nenhum dia de aula. normalizeStatus() não
  // reconhece esses estados extras e caía no default "planejado" mesmo
  // quando a turma já estava em andamento (ou já tinha sido finalizada por
  // data). Por isso: só confiamos no status_turma quando ele é um dos dois
  // estados inequívocos (Concluída/Cancelada); para o resto, a data +
  // status bruto da turma (getStatus) já resolvem "planejada vs. em
  // andamento" corretamente e não dependem de a chamada ter sido lançada.
  const statusCode = ["Concluída", "Cancelada"].includes(resumo?.status_turma)
    ? normalizeStatus(resumo.status_turma)
    : getStatus(item);
  const status = STATUS[statusCode] || STATUS.planejado;
  const meta = parseMetadata(item.descricao, item.modalidade);
  const inicio = item.data_inicio || item.data;
  const fim = item.data_fim;
  const confirmados = resumo ? Number(resumo.treinandos_confirmados || 0) : 0;
  // Auditoria 16/11/2026: o número vem da lista real (ativos) calculada no servidor; o campo digitado na turma
  // (item.participantes) é só a estimativa de turmas ainda sem lista e envelhece quando alguém sai.
  const previstos = resumo && resumo.treinandos_previstos != null
    ? Number(resumo.treinandos_previstos || 0)
    : Number(item.participantes || item.participantes_previstos || 0);
  const progresso = previstos > 0 ? Math.min(100, Math.round((confirmados / previstos) * 100)) : 0;

  // Pacote 3 (redesign, 16/09/2026): ocupação da sala (previstos vs.
  // capacidade cadastrada em /salas) — antes o cartão só mostrava o nome da
  // sala, sem dar noção de se a turma cabe nela.
  const capacidadeSala = sala?.capacidade != null ? Number(sala.capacidade) : null;
  const ocupacaoSalaPct = capacidadeSala > 0 && previstos > 0 ? Math.round((previstos / capacidadeSala) * 100) : null;

  return (
    <article style={{ ...card, ...(selected ? cardSelecionado : null) }}>
      <div style={cardTop}>
        <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
          {selectMode && (
            <input
              type="checkbox"
              checked={!!selected}
              onChange={onToggleSelect}
              style={cardCheckbox}
              aria-label={`Selecionar turma ${item.tema || ""}`}
            />
          )}
          <div style={clientMark}>{String(item.cliente || "T").slice(0, 1).toUpperCase()}</div>
          <div style={{ minWidth: 0 }}>
            <div style={clientName}>{item.cliente || "Sem cliente"}</div>
            <h3 style={cardTitle}>{item.tema || item.titulo || "Turma sem título"}</h3>
          </div>
        </div>
        <span style={{ ...statusBadge, background: status.bg, color: status.color }}>
          {status.icon} {status.label}
        </span>
      </div>

      <div style={needLine}>
        <div style={{ minWidth: 0 }}>
          <span style={needCaption}>Necessidade</span>
          <strong style={needText}>{necessidade?.tema || "Necessidade não vinculada"}</strong>
        </div>
      </div>

      <div style={metricsRow}>
        <div><span style={metricLabel}>Período</span><strong>{formatDate(inicio)}{fim ? ` → ${formatDate(fim)}` : ""}</strong></div>
        <div><span style={metricLabel}>Participantes</span><strong>{fmt(previstos)}{resumo ? ` · ${fmt(confirmados)} confirmados` : ""}</strong></div>
        <div><span style={metricLabel}>Carga</span><strong>{parseHoras(item.carga_horaria)}h{resumo && resumo.horas_aplicadas != null ? ` · ${resumo.horas_aplicadas}h aplicadas` : ""}</strong></div>
        <div><span style={metricLabel}>Formato</span><strong>{meta.modalidade === "presencial" ? "Presencial" : meta.modalidade === "online" ? "Online" : "—"}</strong></div>
        {salaNome && (
          <div>
            <span style={metricLabel}>Sala</span>
            <strong>
              {salaNome}
              {ocupacaoSalaPct != null && (
                <span style={{ ...ocupacaoPill, ...(ocupacaoSalaPct > 100 ? ocupacaoPillEstourou : ocupacaoSalaPct >= 80 ? ocupacaoPillAtencao : ocupacaoPillOk) }}>
                  {fmt(previstos)}/{fmt(capacidadeSala)} · {ocupacaoSalaPct}%
                </span>
              )}
            </strong>
          </div>
        )}
      </div>

      {previstos > 0 && resumo && (
        <div style={{ marginTop: 14 }}>
          <div style={progressHeader}><span>Confirmação de participantes</span><b>{progresso}%</b></div>
          <div style={progressTrack}><div style={{ ...progressBar, width: `${progresso}%` }} /></div>
        </div>
      )}

      <div style={cardBottom}>
        <div style={ownerLine}>
          <span>{nomesInstrutores(item).join(", ") || "Sem instrutor"}</span>
          {item.supervisor && <span>· {item.supervisor}</span>}
        </div>
        <div style={cardActions}>
          {canEdit && <button type="button" style={ghostButton} onClick={() => onEdit(item)}>Editar</button>}
          {canDelete && <button type="button" style={dangerGhost} onClick={() => onDelete(item)}>Excluir</button>}
          <button type="button" style={primarySmall} onClick={() => { window.location.href = `/turma/${item.id}`; }}>Abrir turma →</button>
        </div>
      </div>
    </article>
  );
}

// Next.js exige que useSearchParams() fique dentro de um <Suspense> em rota
// estática, senão o build de produção falha (ver responder-avaliacao/page.js
// e responder-nps/page.js pro mesmo fix) — por isso o componente que lê a
// URL fica separado, e o export default só envolve ele em Suspense.
// Opções do seletor de subtipo. Se a turma já tem um subtipo que foi desativado
// depois, ele continua na lista (marcado) para que editar a turma não apague a
// classificação.
function opcoesSubtipo(subtipos, atual) {
  const opcoes = (subtipos || []).map((x) => ({ value: x.nome, label: x.nome }));
  const valor = String(atual || "").trim();
  if (valor && !opcoes.some((o) => o.value === valor)) {
    opcoes.push({ value: valor, label: `${valor} (fora da lista ativa)` });
  }
  return opcoes;
}

export default function TreinamentosPage() {
  return (
    <Suspense fallback={null}>
      <TreinamentosConteudo />
    </Suspense>
  );
}

function TreinamentosConteudo() {
  const searchParams = useSearchParams();
  const abriuViaLinkRef = useRef(false);
  const [turmas, setTurmas] = useState([]);
  const [usuarios, setUsuarios] = useState([]);
  const [clientes, setClientes] = useState([]);
  const [necessidades, setNecessidades] = useState([]);
  const [resumoPresenca, setResumoPresenca] = useState([]);
  const [salas, setSalas] = useState([]);
  const [subtipos, setSubtipos] = useState([]);
  const [usuario, setUsuario] = useState(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("todas");
  const [clientFilter, setClientFilter] = useState("todos");
  const [periodFilter, setPeriodFilter] = useState("todos");
  const [onlyMine, setOnlyMine] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [formErrors, setFormErrors] = useState({});

  // Pacote 3 (redesign, 16/09/2026): modo de seleção múltipla, pra
  // exportar/agir em várias turmas de uma vez em vez de uma por uma.
  const [selectMode, setSelectMode] = useState(false);
  const [selecionadas, setSelecionadas] = useState(new Set());
  const [exportando, setExportando] = useState(false);
  const [excluindoLote, setExcluindoLote] = useState(false);

  const perfil = String(usuario?.perfil || "").toLowerCase();
  const clienteLogado = usuario?.cliente || "";
  const nomeLogado = usuario?.nome || "";
  const global = isGlobalUser(clienteLogado);
  const canCreate = hasSomeRole(usuario, ["coordenador", "supervisor", "instrutor", "analista_conteudo"]); // analista de conteúdo cria turma desde 30/12/2026
  // Decisão 12: a Assistente de Treinamento pode editar turma de qualquer
  // tenant nesta tela, mas não cria turma nova (ela atua sobre turmas já
  // existentes de clientes que não são o dela — ver entityCrud.js,
  // createMiddlewares desta rota não inclui assistente_treinamento).
  // O analista de conteúdo cria e edita (30/12/2026).
  const canEdit = hasSomeRole(usuario, ["coordenador", "supervisor", "instrutor", "assistente_treinamento", "analista_conteudo"]);
  const canDelete = hasSomeRole(usuario, ["coordenador"]);
  const isInstructor = perfil === "instrutor";
  // RP de origem (27/10/2026): coordenação e assistente vinculam a turma de Avaliação Técnica à RP do R&S.
  const podeRpOrigem = hasSomeRole(usuario, ["coordenador", "assistente_treinamento"]);
  const podeAuditarParticipantes = hasSomeRole(usuario, ["coordenador", "superintendente"]);
  const podeUnificarSupervisores = hasSomeRole(usuario, ["coordenador", "super_admin"]);
  const podeImportarTurmas = hasSomeRole(usuario, ["coordenador", "super_admin"]); // lote de turmas: tarefa de coordenação
  const [rpsLista, setRpsLista] = useState([]);
  const [rpSugestao, setRpSugestao] = useState(null);
  const [rpTodosClientes, setRpTodosClientes] = useState(false);
  const [rpOcultas, setRpOcultas] = useState(0);
  const [rpPreenchido, setRpPreenchido] = useState("");
  const rpTocado = useRef(false);
  const [vinculoAberto, setVinculoAberto] = useState(false);
  const [vinculoLista, setVinculoLista] = useState([]);
  const [vinculoMarcadas, setVinculoMarcadas] = useState(new Set());
  const [vinculoCarregando, setVinculoCarregando] = useState(false);
  const [vinculoSalvando, setVinculoSalvando] = useState(false);
  const ehAvTecForm = useMemo(() => {
    const sel = (subtipos || []).find((x) => x.nome === form.subtipo);
    if (sel?.chave_sistema === "avaliacao_tecnica") return true;
    return String(form.subtipo || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase() === "avaliacao tecnica";
  }, [subtipos, form.subtipo]);

  // Lista de RPs do seletor (17/11/2026): vem pelo CLIENTE da turma (RPs em andamento, de qualquer setor).
  // Recarrega quando muda a data de início, o cliente ou o tema (com espera curta). Turma de Avaliação Técnica
  // sem cliente escolhido ainda lista todas as RPs em andamento do ambiente.
  const mostraRp = podeRpOrigem && (!!form.cliente || ehAvTecForm || !!form.rp_id);
  useEffect(() => {
    if (!modalOpen || !mostraRp) { setRpsLista([]); setRpSugestao(null); setRpOcultas(0); return undefined; }
    let cancelado = false;
    const espera = setTimeout(async () => {
      try {
        const q = new URLSearchParams();
        if (form.data_inicio) q.set("data_inicio", form.data_inicio);
        if (form.cliente) q.set("cliente", form.cliente);
        if (form.tema) q.set("tema", form.tema);
        if (rpTodosClientes) q.set("todos_clientes", "1");
        if (editingId) q.set("turma_id", String(editingId));
        const r = await apiFetch(`/treinamentos/rps-elegiveis?${q.toString()}`);
        if (cancelado) return;
        const lista = Array.isArray(r?.rps) ? r.rps : [];
        setRpsLista(lista);
        setRpSugestao(r?.sugestao || null);
        setRpOcultas(Number(r?.ocultas_outros_clientes) || 0);
        setForm((prev) => {
          // Trocou o cliente e a RP escolhida não é dele: limpa (a pessoa escolhe de novo).
          if (prev.rp_id && !lista.some((x) => String(x.id) === String(prev.rp_id))) return { ...prev, rp_id: "" };
          // Turma nova de Avaliação Técnica: pré-seleciona a sugerida (marcada como "sugerida, confirme").
          if (!editingId && ehAvTecForm && r?.sugestao && !rpTocado.current && !prev.rp_id) return { ...prev, rp_id: String(r.sugestao.rp_id) };
          return prev;
        });
      } catch (_) {
        if (!cancelado) { setRpsLista([]); setRpSugestao(null); setRpOcultas(0); }
      }
    }, 350);
    return () => { cancelado = true; clearTimeout(espera); };
  }, [modalOpen, mostraRp, ehAvTecForm, form.data_inicio, form.cliente, form.tema, editingId, rpTodosClientes]);

  // Escolheu a RP numa turma NOVA: preenche o que ainda está vazio (cliente, datas, treinandos previstos) e avisa o que foi.
  function escolherRp(valor) {
    rpTocado.current = true;
    setField("rp_id", valor);
    setRpPreenchido("");
    const rp = rpsLista.find((x) => String(x.id) === String(valor));
    if (!rp || editingId) return;
    setForm((prev) => {
      const novo = { ...prev };
      if (!prev.cliente && rp.cliente_nome) { novo.cliente = rp.cliente_nome; }
      // As datas da RP são as da avaliação técnica: só preenchem turma de Avaliação Técnica.
      if (ehAvTecForm && !prev.data_inicio && rp.inicio_av) { novo.data_inicio = rp.inicio_av; }
      if (ehAvTecForm && !prev.data_fim && rp.final_av) { novo.data_fim = rp.final_av; }
      const previstos = (ehAvTecForm ? Number(rp.hcs_com_to) : 0) || Number(rp.hcs) || 0;
      if (!String(prev.participantes || "").trim() && previstos > 0) { novo.participantes = String(previstos); }
      return novo;
    });
    // aviso do que foi preenchido (mesma regra de cima, sobre o estado atual do formulário)
    const avisos = [];
    if (!form.cliente && rp.cliente_nome) avisos.push("cliente");
    if (ehAvTecForm && !form.data_inicio && rp.inicio_av) avisos.push("data de início");
    if (ehAvTecForm && !form.data_fim && rp.final_av) avisos.push("data de fim");
    if (!String(form.participantes || "").trim() && ((ehAvTecForm ? Number(rp.hcs_com_to) : 0) || Number(rp.hcs))) avisos.push("treinandos previstos");
    if (avisos.length) setRpPreenchido(`Preenchido pela RP: ${avisos.join(", ")}. Confira antes de salvar.`);
  }

  // Disponibilidade das salas para o período/horário do formulário (04/11/2026): só aparecem como
  // selecionáveis as salas livres; as ocupadas ficam visíveis, desabilitadas, com quem ocupa.
  const [dispSalas, setDispSalas] = useState(null);
  useEffect(() => {
    if (!modalOpen || form.modalidade === "online" || !form.data_inicio || !form.data_fim || !form.hora_inicio || !form.hora_fim || form.hora_fim <= form.hora_inicio || form.data_fim < form.data_inicio) {
      setDispSalas(null);
      return undefined;
    }
    let cancelado = false;
    const espera = setTimeout(async () => {
      try {
        const q = new URLSearchParams({ data_inicio: form.data_inicio, data_fim: form.data_fim, hora_inicio: form.hora_inicio, hora_fim: form.hora_fim });
        if (editingId) q.set("excluir_treinamento_id", String(editingId));
        if (form.sala_id) q.set("sala_atual_id", String(form.sala_id));
        const r = await apiFetch(`/salas/disponibilidade?${q.toString()}`);
        if (!cancelado) setDispSalas(r && Array.isArray(r.salas) ? { retroativa: !!r.retroativa, salas: r.salas } : null);
      } catch (_) {
        if (!cancelado) setDispSalas(null);
      }
    }, 300);
    return () => { cancelado = true; clearTimeout(espera); };
  }, [modalOpen, form.modalidade, form.data_inicio, form.data_fim, form.hora_inicio, form.hora_fim, editingId]);

  const opcoesSala = useMemo(() => {
    const dispPorId = new Map((dispSalas?.salas || []).map((x) => [Number(x.id), x]));
    // Salas por ambiente (17/11/2026): só as salas habilitadas no ambiente (a sala que a turma já usa fica, para não sumir ao editar).
    return salas.filter((s) => s.habilitada !== false || String(form.sala_id) === String(s.id)).map((s) => {
      const d = dispPorId.get(Number(s.id));
      if (d && d.disponivel === false) {
        const c = (d.conflitos || [])[0];
        const quem = c ? (c.outro_ambiente
          ? `ocupada por outro ambiente, ${String(c.hora_inicio || "").slice(0, 5)}–${String(c.hora_fim || "").slice(0, 5)}`
          : `${c.tipo === "bloqueio" ? "bloqueada" : "ocupada"}: ${c.cliente || ""}${c.tema ? ` · ${c.tema}` : ""}, ${String(c.hora_inicio || "").slice(0, 5)}–${String(c.hora_fim || "").slice(0, 5)}`) : "ocupada";
        return { value: String(s.id), label: `${s.nome} — ${quem}`, disabled: String(form.sala_id) !== String(s.id) };
      }
      return { value: String(s.id), label: s.nome };
    });
  }, [salas, dispSalas, form.sala_id]);

  const resumoSalas = useMemo(() => {
    if (!dispSalas) return null;
    const livres = dispSalas.salas.filter((x) => x.disponivel !== false).length;
    return { livres, total: dispSalas.salas.length, retroativa: dispSalas.retroativa };
  }, [dispSalas]);

  async function abrirVinculoEmLote() {
    setVinculoAberto(true); setVinculoCarregando(true); setVinculoLista([]); setVinculoMarcadas(new Set());
    try {
      const r = await apiFetch("/treinamentos/vincular-rp-sugestoes");
      const lista = Array.isArray(r?.sugestoes) ? r.sugestoes : [];
      setVinculoLista(lista);
      setVinculoMarcadas(new Set(lista.filter((x) => x.confere_pelo_nome && Math.abs(x.dias) <= 1).map((x) => x.turma.id)));
    } catch (err) {
      setError(err.message || "Não foi possível buscar as sugestões.");
      setVinculoAberto(false);
    } finally {
      setVinculoCarregando(false);
    }
  }

  async function gravarVinculoEmLote() {
    const vinculos = vinculoLista.filter((x) => vinculoMarcadas.has(x.turma.id)).map((x) => ({ turma_id: x.turma.id, rp_id: x.rp.id }));
    if (!vinculos.length) return;
    try {
      setVinculoSalvando(true); setError("");
      const r = await apiFetch("/treinamentos/vincular-rp", { method: "POST", body: JSON.stringify({ vinculos }) });
      const ign = Array.isArray(r?.ignoradas) ? r.ignoradas.length : 0;
      setSuccess(`${r?.vinculadas || 0} turma(s) vinculada(s) à RP de origem${ign ? `; ${ign} ignorada(s)` : ""}.`);
      setVinculoAberto(false);
      await carregar();
    } catch (err) {
      setError(err.message || "Não foi possível gravar os vínculos.");
    } finally {
      setVinculoSalvando(false);
    }
  }

  async function carregar() {
    try {
      setLoading(true);
      setError("");
      const [turmasData, usuariosData, clientesData, resumoData, necessidadesData, salasData, subtiposData, adicionaisData] = await Promise.all([
        apiFetch("/treinamentos"),
        // Quem não lista usuários (analista de conteúdo) escolhe o instrutor pelo cadastro de instrutores.
        apiFetch("/usuarios").catch(() => apiFetch("/instrutores/opcoes")
          .then((r) => (Array.isArray(r?.nomes) ? r.nomes.map((nome, i) => ({ id: `opc-${i}`, nome, perfil: "instrutor", cliente: "" })) : []))
          .catch(() => [])),
        apiFetch("/clientes").catch(() => []),
        apiFetch("/presenca-resumo").catch(() => null),
        apiFetch("/necessidades").catch(() => null),
        apiFetch("/salas").catch(() => []),
        apiFetch("/subtipos").catch(() => []),
        apiFetch("/treinamentos-instrutores").catch(() => null),
      ]);
      const mapaAdicionais = (adicionaisData && adicionaisData.mapa) || {};
      setTurmas(Array.isArray(turmasData) ? turmasData.map((x) => ({ ...x, instrutores_adicionais: mapaAdicionais[x.id] || [] })) : []);
      setUsuarios(Array.isArray(usuariosData) ? usuariosData : []);
      setClientes(Array.isArray(clientesData) ? clientesData : []);
      setResumoPresenca(Array.isArray(resumoData?.itens) ? resumoData.itens : []);
      setNecessidades(normalizeNecessidades(necessidadesData));
      setSalas(Array.isArray(salasData) ? salasData.filter((s) => s.ativo) : []);
      setSubtipos(Array.isArray(subtiposData) ? subtiposData : []);
    } catch (err) {
      setError(err.message || "Não foi possível carregar as turmas.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    const stored = getStoredUser();
    setUsuario(stored);
    carregar();
  }, []);

  const resumoPorId = useMemo(() => new Map(resumoPresenca.map((x) => [Number(x.id), x])), [resumoPresenca]);
  const necessidadePorId = useMemo(() => new Map(necessidades.map((x) => [Number(x.id), x])), [necessidades]);
  const salaNomePorId = useMemo(() => new Map(salas.map((x) => [Number(x.id), x.nome])), [salas]);
  // Pacote 3 (redesign, 16/09/2026): o cartão não mostrava a proporção de
  // ocupação da sala (previstos vs. capacidade cadastrada) — só o nome.
  // `salas` já vem com `capacidade` da API (GET /api/salas), só faltava usar.
  const salaPorId = useMemo(() => new Map(salas.map((x) => [Number(x.id), x])), [salas]);

  const clientesOptions = useMemo(() => {
    const list = clientes.map((x) => x.nome).filter(Boolean).sort((a, b) => a.localeCompare(b, "pt-BR"));
    if (!isInstructor && perfil !== "supervisor") return list;
    return list.filter((x) => temClienteEmComum(x, clienteLogado));
  }, [clientes, isInstructor, perfil, clienteLogado]);

  const instrutores = useMemo(() => {
    // 30/12/2026: o analista de conteúdo também conduz/gere turmas — pode ser o responsável (campo "Instrutor") e instrutor adicional.
    let list = usuarios.filter((x) => ["instrutor", "analista_conteudo"].includes(String(x.perfil || "").toLowerCase()));
    // Quem não lista usuários (o próprio analista) recebe só o cadastro de instrutores: inclui o próprio nome para poder se escolher.
    if (perfil === "analista_conteudo" && nomeLogado && !list.some((x) => x.nome === nomeLogado)) {
      list = [...list, { id: "eu", nome: nomeLogado, perfil: "analista_conteudo", cliente: "" }];
    }
    if (isInstructor) list = list.filter((x) => x.nome === nomeLogado);
    else if (perfil === "supervisor" && !global) list = list.filter((x) => temClienteEmComum(x.cliente, clienteLogado));
    return list.sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));
  }, [usuarios, isInstructor, nomeLogado, perfil, global, clienteLogado]);

  const supervisores = useMemo(() => {
    let list = usuarios.filter((x) => String(x.perfil || "").toLowerCase() === "supervisor");
    if (perfil === "instrutor" && !global) list = list.filter((x) => temClienteEmComum(x.cliente, clienteLogado));
    if (perfil === "supervisor" && !global) list = list.filter((x) => x.nome === nomeLogado);
    return list.sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));
  }, [usuarios, perfil, global, clienteLogado, nomeLogado]);

  const necessidadesDisponiveis = useMemo(() => {
    return necessidades
      .filter((n) => n.status_calculado !== "atendida" && n.status_calculado !== "cancelada")
      .filter((n) => !form.cliente || temClienteEmComum(n.cliente, form.cliente))
      .sort((a, b) => String(a.tema || "").localeCompare(String(b.tema || ""), "pt-BR"));
  }, [necessidades, form.cliente]);

  const kpis = useMemo(() => {
    const base = isInstructor ? turmas.filter((x) => ehDoInstrutor(x, nomeLogado)) : turmas;
    const hoje = new Date(); hoje.setHours(0, 0, 0, 0);
    const andamento = base.filter((x) => getStatus(x) === "em_andamento").length;
    const proximas = base.filter((x) => {
      const d = parseDateOnly(x.data_inicio || x.data);
      return d && d >= hoje && d <= new Date(hoje.getTime() + 30 * 86400000);
    }).length;
    const concluidas = base.filter((x) => getStatus(x) === "concluido").length;
    const horasMes = base.filter((x) => {
      const d = parseDateOnly(x.data_inicio || x.data);
      return d && d.getMonth() === hoje.getMonth() && d.getFullYear() === hoje.getFullYear();
    }).reduce((sum, x) => sum + parseHoras(x.carga_horaria), 0);
    // Horas aplicadas: aula a aula quando a turma tem cronograma, senão
    // carga horária nominal de turma que já rodou/está rodando — mesma
    // fonte da página Capacidade e do Indicadores (vem de /presenca-resumo).
    const horasAplicadas = base.reduce((sum, x) => sum + Number(resumoPorId.get(Number(x.id))?.horas_aplicadas || 0), 0);
    const pendencias = base.filter((x) => !x.necessidade_id).length;
    const next = base.filter((x) => {
      const d = parseDateOnly(x.data_inicio || x.data);
      return d && d >= hoje && getStatus(x) !== "cancelada";
    }).sort((a, b) => parseDateOnly(a.data_inicio || a.data) - parseDateOnly(b.data_inicio || b.data))[0];
    return { base, andamento, proximas, concluidas, horasMes, horasAplicadas, pendencias, next };
  }, [turmas, isInstructor, nomeLogado, resumoPorId]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const hoje = new Date(); hoje.setHours(0, 0, 0, 0);
    const limite = new Date(hoje.getTime() + 30 * 86400000);
    return turmas.filter((item) => {
      if (onlyMine && !ehDoInstrutor(item, nomeLogado)) return false;
      if (statusFilter !== "todas" && getStatus(item) !== statusFilter) return false;
      if (clientFilter !== "todos" && String(item.cliente || "") !== clientFilter) return false;
      if (periodFilter !== "todos") {
        const d = parseDateOnly(item.data_inicio || item.data);
        if (!d) return false;
        if (periodFilter === "hoje" && d.getTime() !== hoje.getTime()) return false;
        if (periodFilter === "30dias" && (d < hoje || d > limite)) return false;
        if (periodFilter === "mes") {
          if (d.getMonth() !== hoje.getMonth() || d.getFullYear() !== hoje.getFullYear()) return false;
        }
      }
      if (!q) return true;
      const necessidade = necessidadePorId.get(Number(item.necessidade_id));
      const haystack = [item.tema, item.cliente, ...nomesInstrutores(item), item.supervisor, necessidade?.tema].join(" ").toLowerCase();
      return haystack.includes(q);
    });
  }, [turmas, search, statusFilter, clientFilter, periodFilter, onlyMine, nomeLogado, necessidadePorId]);

  function openCreate() {
    rpTocado.current = false;
    setRpTodosClientes(false); setRpPreenchido("");
    setEditingId(null);
    setForm({ ...EMPTY_FORM, cliente: isInstructor && clientesOptions.length === 1 ? clientesOptions[0] : "", instrutor: isInstructor ? nomeLogado : "", supervisor: perfil === "supervisor" ? nomeLogado : "" });
    setFormErrors({}); setError(""); setSuccess(""); setModalOpen(true);
  }

  function openEdit(item) {
    if (!canEdit) return;
    rpTocado.current = true;
    setRpTodosClientes(false); setRpPreenchido("");
    const meta = parseMetadata(item.descricao, item.modalidade);
    setEditingId(item.id);
    setForm({
      ...EMPTY_FORM,
      tema: item.tema || "",
      cliente: item.cliente || "",
      necessidade_id: item.necessidade_id ? String(item.necessidade_id) : "",
      instrutor: item.instrutor || "",
      instrutores_adicionais: Array.isArray(item.instrutores_adicionais) ? item.instrutores_adicionais : [],
      supervisor: item.supervisor || "",
      publico: item.publico || "",
      carga_horaria: item.carga_horaria ?? "",
      participantes: item.participantes ?? item.participantes_previstos ?? "",
      status: normalizeStatus(item.status),
      data_inicio: String(item.data_inicio || item.data || "").slice(0, 10),
      data_fim: String(item.data_fim || "").slice(0, 10),
      modalidade: meta.modalidade || "",
      descricao: meta.descricao || "",
      hora_inicio: String(item.hora_inicio || "").slice(0, 5),
      hora_fim: String(item.hora_fim || "").slice(0, 5),
      sala_id: item.sala_id ? String(item.sala_id) : item.sala_outro_local ? "outro" : "",
      sala_outro_local: item.sala_outro_local || "",
      subtipo: item.subtipo || "",
      rp_id: item.rp_id ? String(item.rp_id) : "",
    });
    setFormErrors({}); setError(""); setSuccess(""); setModalOpen(true);
  }

  function abrirCriacaoParaNecessidade(necessidade) {
    rpTocado.current = false;
    setEditingId(null);
    setForm({
      ...EMPTY_FORM,
      cliente: necessidade.cliente || (isInstructor && clientesOptions.length === 1 ? clientesOptions[0] : ""),
      necessidade_id: String(necessidade.id),
      instrutor: isInstructor ? nomeLogado : "",
      supervisor: perfil === "supervisor" ? nomeLogado : "",
    });
    setFormErrors({}); setError(""); setSuccess(""); setModalOpen(true);
  }

  // Vem do botão "+ Criar turma" na página de Necessidades
  // (/treinamentos?abrir=novo&necessidade_id=123) — antes esse botão apontava
  // pra uma rota que não existia (/treinamentos/novo, 404). Espera a lista de
  // necessidades carregar pra já abrir o modal com a necessidade vinculada.
  useEffect(() => {
    if (loading || abriuViaLinkRef.current) return;
    if (searchParams.get("abrir") !== "novo") return;
    abriuViaLinkRef.current = true;
    if (!canCreate) return;
    const necessidadeId = Number(searchParams.get("necessidade_id"));
    const necessidade = necessidadeId ? necessidades.find((n) => Number(n.id) === necessidadeId) : null;
    if (necessidade) abrirCriacaoParaNecessidade(necessidade);
    else openCreate();
  }, [loading, necessidades, searchParams, canCreate]);

  function setField(name, value) {
    setForm((prev) => ({ ...prev, [name]: value }));
    setFormErrors((prev) => ({ ...prev, [name]: "" }));
    if (name === "cliente") setForm((prev) => ({ ...prev, cliente: value, necessidade_id: "" }));
    // Turma online não usa sala física — ao selecionar essa modalidade, a
    // reserva de sala (e o "outro local") é limpa e some do formulário, em
    // vez de só desabilitar com um valor escondido ainda selecionado.
    if (name === "modalidade" && value === "online") {
      setForm((prev) => ({ ...prev, modalidade: value, sala_id: "", sala_outro_local: "" }));
      setFormErrors((prev) => ({ ...prev, sala_outro_local: "" }));
    }
  }

  function validate() {
    const errors = {};
    if (!form.tema.trim()) errors.tema = "Informe o nome da turma.";
    if (!form.cliente) errors.cliente = "Selecione o cliente.";
    if (!form.instrutor) errors.instrutor = "Selecione o instrutor.";
    if (!form.data_inicio) errors.data_inicio = "Informe a data de início.";
    if (!form.data_fim) errors.data_fim = "Informe a data de fim.";
    if (form.data_inicio && form.data_fim && form.data_fim < form.data_inicio) errors.data_fim = "A data final não pode ser anterior à inicial.";
    if (!form.modalidade) errors.modalidade = "Selecione a modalidade.";
    // Decisão 17: horário é opcional (turma sem horário real cai no cálculo
    // por dias úteis na hora de gerar cronograma), mas se um dos dois campos
    // foi preenchido o outro também precisa ser, e fim tem que vir depois do
    // início — mesma checagem que o backend faz em sanitizarEscritaTreinamento
    // (index.js), replicada aqui só para dar o erro na hora, sem round-trip.
    if ((form.hora_inicio && !form.hora_fim) || (!form.hora_inicio && form.hora_fim)) {
      errors.hora_fim = "Informe início e fim do horário, ou deixe os dois em branco.";
    } else if (form.hora_inicio && form.hora_fim && form.hora_fim <= form.hora_inicio) {
      errors.hora_fim = "O horário de fim precisa ser depois do início.";
    }
    if (form.sala_id === "outro" && !form.sala_outro_local.trim()) {
      errors.sala_outro_local = "Informe o local, já que a sala não é uma das cadastradas.";
    }
    return errors;
  }

  async function save(event) {
    event.preventDefault();
    const errors = validate();
    if (Object.keys(errors).length) { setFormErrors(errors); return; }
    try {
      setSaving(true); setError(""); setSuccess("");
      const payload = {
        tema: form.tema.trim(), cliente: form.cliente, necessidade_id: form.necessidade_id ? Number(form.necessidade_id) : null, instrutor: isInstructor && !editingId ? nomeLogado : form.instrutor,
        supervisor: perfil === "supervisor" ? nomeLogado : form.supervisor, publico: form.publico, carga_horaria: form.carga_horaria,
        participantes: Number(form.participantes || 0), participantes_previstos: Number(form.participantes || 0), status: form.status || "planejado",
        data_inicio: form.data_inicio, data_fim: form.data_fim, data: form.data_inicio, descricao: buildDescricao(form), modalidade: form.modalidade,
        // Decisões 1/17/20: horário real (usado pelo cronograma automático),
        // reserva de sala (catálogo global ou "outro local" em texto livre)
        // e subtipo/subdivisão — todos opcionais.
        hora_inicio: form.hora_inicio || null,
        hora_fim: form.hora_fim || null,
        sala_id: form.sala_id && form.sala_id !== "outro" ? Number(form.sala_id) : null,
        sala_outro_local: form.sala_id === "outro" ? form.sala_outro_local.trim() : null,
        subtipo: form.subtipo || null,
        // RP de origem: só coordenação/assistente enviam (qualquer subtipo; vazio solta o vínculo).
        ...(podeRpOrigem ? { rp_id: form.rp_id ? Number(form.rp_id) : null } : {}),
      };
      let turmaId = editingId;
      if (editingId) await apiFetch(`/treinamentos/${editingId}`, { method: "PUT", body: JSON.stringify(payload) });
      else {
        const criada = await apiFetch("/treinamentos", { method: "POST", body: JSON.stringify(payload) });
        turmaId = criada?.id || null;
      }
      // TBT: instrutores adicionais (só a gestão mexe na lista; o instrutor vê a dele)
      if (!isInstructor && turmaId && (editingId || form.instrutores_adicionais.length)) {
        await apiFetch(`/treinamentos/${turmaId}/instrutores`, {
          method: "PUT",
          body: JSON.stringify({ instrutores: form.instrutores_adicionais }),
        });
      }
      setSuccess(editingId ? "Turma atualizada com sucesso." : "Turma criada com sucesso.");
      setModalOpen(false);
      await carregar();
    } catch (err) {
      setError(err.message || "Não foi possível salvar a turma.");
    } finally { setSaving(false); }
  }

  async function deleteTurma(item) {
    if (!canDelete) return;
    if (!window.confirm(`Excluir a turma “${item.tema || "sem título"}”? Essa ação remove os dados relacionados.`)) return;
    try {
      setError("");
      await apiFetch(`/treinamentos/${item.id}`, { method: "DELETE" });
      setSuccess("Turma excluída com sucesso.");
      await carregar();
    } catch (err) { setError(err.message || "Não foi possível excluir a turma."); }
  }

  function toggleSelectMode() {
    setSelectMode((v) => !v);
    setSelecionadas(new Set());
  }

  function toggleSelecionada(id) {
    setSelecionadas((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }

  function selecionarTodosVisiveis() {
    setSelecionadas(new Set(filtered.map((item) => item.id)));
  }

  // Auditoria 16/11/2026: confere em todas as turmas o número gravado × lista ativa × presenças de quem saiu da lista.
  async function baixarAuditoriaParticipantes() {
    try {
      setError(""); setSuccess("");
      await apiDownload("/treinamentos/auditoria-participantes?formato=xlsx", "auditoria-participantes-turmas.xlsx");
    } catch (err) {
      setError(err.message || "Não foi possível gerar a auditoria de participantes.");
    }
  }

  async function corrigirNumerosParticipantes() {
    try {
      setError(""); setSuccess("");
      const aud = await apiFetch("/treinamentos/auditoria-participantes");
      const alvo = (aud?.itens || []).filter((i) => i.sincronizavel);
      if (!alvo.length) { setSuccess("Todas as turmas com lista já estão com o número de participantes igual à lista ativa."); return; }
      const amostra = alvo.slice(0, 8).map((i) => `• ${i.turma}: ${i.numero_gravado} → ${i.lista_ativos}`).join("\n");
      const mais = alvo.length > 8 ? `\n… e mais ${alvo.length - 8} turma(s)` : "";
      if (!window.confirm(`Ajustar o número de participantes de ${alvo.length} turma(s) para a quantidade real da lista (sem desistentes)?\n\n${amostra}${mais}\n\nNenhum participante nem presença é apagado.`)) return;
      const r = await apiFetch("/treinamentos/auditoria-participantes/sincronizar", { method: "POST", body: JSON.stringify({ confirmar: true, ids: alvo.map((i) => i.id) }) });
      setSuccess(`${r?.atualizadas || 0} turma(s) ajustada(s) para a lista ativa.`);
      await carregar();
    } catch (err) {
      setError(err.message || "Não foi possível ajustar os números de participantes.");
    }
  }

  async function exportarSelecionadas() {
    if (!selecionadas.size) return;
    try {
      setExportando(true);
      setError("");
      await apiDownload(`/treinamentos/exportar-selecionadas?ids=${[...selecionadas].join(",")}`, "turmas-selecionadas.xlsx");
    } catch (err) {
      setError(err.message || "Não foi possível exportar as turmas selecionadas.");
    } finally {
      setExportando(false);
    }
  }

  async function relatorioSelecionadasExcel() {
    if (!selecionadas.size) return;
    try {
      setExportando(true);
      setError("");
      await apiDownload(`/treinamentos/relatorio-lote?ids=${[...selecionadas].join(",")}&formato=xlsx`, "relatorio-turmas.xlsx");
    } catch (err) {
      setError(err.message || "Não foi possível gerar o relatório das turmas selecionadas.");
    } finally {
      setExportando(false);
    }
  }

  function relatorioSelecionadasPdf() {
    if (!selecionadas.size) return;
    if (selecionadas.size > 40) {
      setError("Selecione no máximo 40 turmas por relatório.");
      return;
    }
    window.open(`/relatorio-turma?ids=${[...selecionadas].join(",")}`, "_blank");
  }

  async function excluirSelecionadas() {
    if (!canDelete || !selecionadas.size) return;
    if (!window.confirm(`Excluir ${selecionadas.size} turma(s) selecionada(s)? Essa ação remove os dados relacionados de cada uma.`)) return;
    try {
      setExcluindoLote(true);
      setError("");
      for (const id of selecionadas) {
        await apiFetch(`/treinamentos/${id}`, { method: "DELETE" });
      }
      setSuccess(`${selecionadas.size} turma(s) excluída(s) com sucesso.`);
      setSelecionadas(new Set());
      setSelectMode(false);
      await carregar();
    } catch (err) {
      setError(err.message || "Não foi possível excluir todas as turmas selecionadas.");
      await carregar();
    } finally {
      setExcluindoLote(false);
    }
  }

  return (
    <PortalShell>
      <main style={page}>
      <div style={{ marginBottom: 20 }}>
        <PageHero
          eyebrow="Portal T&D · Operação"
          title="Gestão de Turmas"
          subtitle={isInstructor ? `Olá, ${nomeLogado || "instrutor"}. Aqui está o que precisa da sua atenção.` : "Planeje, acompanhe e organize as formações em um só lugar."}
        />
      </div>

      {error && <div style={alertError}>{error}</div>}
      {success && <div style={alertSuccess}>{success}</div>}

      <section style={kpiGrid}>
        <StatCard title={isInstructor ? "Minhas turmas" : "Turmas na base"} value={fmt(kpis.base.length)} subtitle={`${fmt(kpis.proximas)} próximas`} accent={chart.blue} />
        <StatCard title="Em andamento" value={fmt(kpis.andamento)} subtitle="Execuções ativas" accent={colors.success} />
        <StatCard title="Horas aplicadas" value={`${fmt(kpis.horasAplicadas)}h`} subtitle="Mesma base do Indicadores" accent={chart.purple} />
        <StatCard title="Horas previstas no mês" value={`${fmt(kpis.horasMes)}h`} subtitle={`Carga das turmas que começam no mês · ${fmt(kpis.concluidas)} turmas concluídas no total`} accent={chart.blue} />
        <StatCard title="Sem necessidade" value={fmt(kpis.pendencias)} subtitle={kpis.pendencias ? "Atenção necessária" : "Base consistente"} accent={kpis.pendencias ? colors.warning : colors.neutral} />
      </section>

      <section style={actionStrip}>
        <div>
          <span style={stripEyebrow}>PRÓXIMA TURMA</span>
          <strong style={stripTitle}>{kpis.next ? kpis.next.tema : "Nenhuma turma agendada"}</strong>
          {kpis.next && <span style={stripMeta}>{formatDate(kpis.next.data_inicio || kpis.next.data)} · {kpis.next.cliente || "Sem cliente"}</span>}
        </div>
        {kpis.next && <button type="button" style={stripButton} onClick={() => { window.location.href = `/turma/${kpis.next.id}`; }}>Abrir turma →</button>}
      </section>

      <section style={toolbarCard}>
        <div style={toolbarTop}>
          <div>
            <h2 style={sectionTitle}>Minhas turmas</h2>
            <p style={sectionSubtitle}>{filtered.length} resultado(s) · visão operacional</p>
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            <button type="button" style={mineToggle(onlyMine)} onClick={() => setOnlyMine((v) => !v)}>{onlyMine ? "Somente minhas" : "Mostrar minhas"}</button>
            <button type="button" style={mineToggle(selectMode)} onClick={toggleSelectMode}>{selectMode ? "Cancelar seleção" : "Selecionar turmas"}</button>
            {podeAuditarParticipantes && <button type="button" style={mineToggle(false)} onClick={baixarAuditoriaParticipantes} title="Excel com todas as turmas: número gravado, lista ativa, o que a tela mostra e nomes com presença fora da lista">Auditar participantes</button>}
            {podeAuditarParticipantes && <button type="button" style={mineToggle(false)} onClick={corrigirNumerosParticipantes} title="Ajusta o número de participantes gravado nas turmas para a quantidade real da lista (sem desistentes)">Corrigir números</button>}
            {podeImportarTurmas && <button type="button" style={mineToggle(false)} onClick={() => { window.location.href = "/treinamentos/importar"; }} title="Cadastre várias turmas de uma vez, por planilha (modelo para baixar, conferência antes de gravar)">📥 Importar turmas</button>}
            {podeUnificarSupervisores && <button type="button" style={mineToggle(false)} onClick={() => { window.location.href = "/treinamentos/unificar-supervisores"; }} title="Nomes de supervisor iguais escritos de jeitos diferentes (com e sem acento) viram um só nas turmas, participantes e jornadas">🧹 Unificar supervisores</button>}
            {podeRpOrigem && <button type="button" style={mineToggle(false)} onClick={abrirVinculoEmLote} title="Revisa e grava a RP de origem das turmas de Avaliação Técnica que ainda não têm vínculo">Vincular RPs sugeridas</button>}
            {canCreate && <button type="button" style={btnNovo} onClick={openCreate}>+ Criar nova turma</button>}
          </div>
        </div>

        {selectMode && (
          <div style={selectionBar}>
            <span style={selectionCount}>{selecionadas.size} de {filtered.length} selecionada(s)</span>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <button type="button" style={ghostButton} onClick={selecionarTodosVisiveis}>Selecionar visíveis</button>
              <button type="button" style={ghostButton} onClick={() => setSelecionadas(new Set())}>Limpar</button>
              <button type="button" style={primarySmall} disabled={!selecionadas.size || exportando} onClick={exportarSelecionadas}>
                {exportando ? "Exportando..." : "Exportar Excel"}
              </button>
              <button type="button" style={ghostButton} disabled={!selecionadas.size || exportando} onClick={relatorioSelecionadasExcel} title="Relatório geral de cada turma selecionada, em Excel (resumo, participantes, cronograma, NPS e avaliações)">
                Relatório geral (Excel)
              </button>
              <button type="button" style={ghostButton} disabled={!selecionadas.size} onClick={relatorioSelecionadasPdf} title="Abre o relatório geral das turmas selecionadas para imprimir ou salvar em PDF">
                Relatório geral (PDF)
              </button>
              {canDelete && (
                <button type="button" style={dangerGhost} disabled={!selecionadas.size || excluindoLote} onClick={excluirSelecionadas}>
                  {excluindoLote ? "Excluindo..." : "Excluir selecionadas"}
                </button>
              )}
            </div>
          </div>
        )}
        <div style={filtersGrid}>
          <div style={searchWrap}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#94a3b8" strokeWidth="2.2" strokeLinecap="round">
              <circle cx="11" cy="11" r="8" /><path d="m21 21-4.35-4.35" />
            </svg>
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Buscar turma, cliente ou necessidade..." style={searchInput} />
          </div>
          <Select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} options={[{ value: "todas", label: "Todos os status" }, ...Object.entries(STATUS).map(([value, x]) => ({ value, label: x.label }))]} />
          <Select value={clientFilter} onChange={(e) => setClientFilter(e.target.value)} options={[{ value: "todos", label: "Todos os clientes" }, ...clientesOptions.map((x) => ({ value: x, label: x }))]} />
          <Select value={periodFilter} onChange={(e) => setPeriodFilter(e.target.value)} options={[{ value: "todos", label: "Qualquer período" }, { value: "hoje", label: "Hoje" }, { value: "30dias", label: "Próximos 30 dias" }, { value: "mes", label: "Este mês" }]} />
        </div>
      </section>

      <section style={{ display: "grid", gap: 12 }}>
        {loading ? <div style={emptyState}><div style={spinner} />Carregando suas turmas...</div> : filtered.length === 0 ? (
          <div style={emptyState}><div style={emptyIcon}>🎓</div><strong>Nenhuma turma encontrada</strong><span>Ajuste os filtros ou crie uma nova turma para começar.</span>{canCreate && <button type="button" style={createButtonSmall} onClick={openCreate}>+ Criar nova turma</button>}</div>
        ) : filtered.map((item) => (
          <TurmaCard
            key={item.id}
            item={item}
            necessidade={necessidadePorId.get(Number(item.necessidade_id))}
            resumo={resumoPorId.get(Number(item.id))}
            salaNome={item.sala_outro_local || salaNomePorId.get(Number(item.sala_id)) || ""}
            sala={item.sala_id ? salaPorId.get(Number(item.sala_id)) : null}
            canEdit={canEdit}
            canDelete={canDelete}
            onEdit={openEdit}
            onDelete={deleteTurma}
            selectMode={selectMode}
            selected={selecionadas.has(item.id)}
            onToggleSelect={() => toggleSelecionada(item.id)}
          />
        ))}
      </section>

      {vinculoAberto && (
        <Modal title="Vincular RPs sugeridas" subtitle="Turmas de Avaliação Técnica sem RP de origem, com a RP do R&S do mesmo cliente que começa na mesma data (até 3 dias de diferença). Confira e marque as que estão certas." onClose={() => !vinculoSalvando && setVinculoAberto(false)}>
          <div style={{ padding: "6px 24px 8px", display: "grid", gap: 8, maxHeight: "55vh", overflowY: "auto" }}>
            {vinculoCarregando && <p style={sectionSubtitle}>Buscando sugestões...</p>}
            {!vinculoCarregando && !vinculoLista.length && <p style={sectionSubtitle}>Nenhuma sugestão: as turmas de Avaliação Técnica já têm RP de origem ou não há RP com início próximo.</p>}
            {vinculoLista.map((x) => (
              <label key={x.turma.id} style={{ display: "grid", gridTemplateColumns: "22px 1fr", gap: 10, alignItems: "start", border: "1px solid #e2e8f0", borderRadius: 12, padding: "10px 12px", cursor: "pointer", background: vinculoMarcadas.has(x.turma.id) ? "#eff6ff" : "#fff" }}>
                <input
                  type="checkbox"
                  checked={vinculoMarcadas.has(x.turma.id)}
                  onChange={() => setVinculoMarcadas((prev) => { const n = new Set(prev); if (n.has(x.turma.id)) n.delete(x.turma.id); else n.add(x.turma.id); return n; })}
                />
                <span style={{ fontSize: 13, lineHeight: 1.45, color: "#0f172a" }}>
                  <strong>{x.turma.tema}</strong> · {x.turma.cliente || "sem cliente"} · início {formatDate(x.turma.data_inicio)}
                  <br />
                  <span style={{ color: "#475569" }}>
                    RP {x.rp.chamado || "sem chamado"} · {x.rp.produto} · {x.rp.site}{x.rp.cargo ? ` · ${x.rp.cargo}` : ""} · início {formatDate(x.rp.inicio_av)}{x.rp.hcs_com_to ? ` · ${x.rp.hcs_com_to} candidato(s)` : ""}
                  </span>
                  <br />
                  <span style={{ fontSize: 12, color: x.confere_pelo_nome && x.dias === 0 ? "#047857" : "#b45309", fontWeight: 700 }}>
                    {x.dias === 0 ? "Mesma data" : `${Math.abs(x.dias)} dia(s) ${x.dias > 0 ? "depois" : "antes"} da RP`} · {x.confere_pelo_nome ? "nome confere" : "nome não confere, confira com atenção"}
                  </span>
                </span>
              </label>
            ))}
          </div>
          <div style={modalFooter}>
            <span style={requiredFooter}>{vinculoMarcadas.size} de {vinculoLista.length} marcada(s). Nada é gravado sem a sua confirmação.</span>
            <div style={{ display: "flex", gap: 10 }}>
              <button type="button" disabled={vinculoSalvando} style={secondaryButton} onClick={() => setVinculoAberto(false)}>Cancelar</button>
              <button type="button" disabled={vinculoSalvando || !vinculoMarcadas.size} style={{ ...createButton, background: "#1d4ed8", color: "#fff" }} onClick={gravarVinculoEmLote}>{vinculoSalvando ? "Gravando..." : "Vincular marcadas"}</button>
            </div>
          </div>
        </Modal>
      )}
      {modalOpen && (
        <Modal title={editingId ? "Editar turma" : "Criar nova turma"} subtitle="Preencha os dados essenciais. A necessidade pode ser vinculada agora ou posteriormente." onClose={() => !saving && setModalOpen(false)}>
          <form onSubmit={save}>
            <div style={optionalNotice}><span style={noticeIcon}>🎯</span><div><strong>Necessidade de treinamento <span style={{ fontWeight: 500, color: colors.textMuted }}>(opcional)</span></strong><span>Se houver uma necessidade formal, você pode vinculá-la agora. A turma também pode ser criada sem esse vínculo.</span></div></div>

            <FormSection step="1" title="Identificação" hint="O que é a turma, para quem, e quem conduz.">
              <Field label="Necessidade (opcional)" hint="Você pode vincular uma necessidade agora ou deixar para depois.">
                <Select value={form.necessidade_id} onChange={(e) => setField("necessidade_id", e.target.value)} options={necessidadesDisponiveis.map((n) => ({ value: String(n.id), label: `${n.cliente} — ${n.tema} · ${n.horas_atendidas || 0}h / ${n.horas_necessarias || "?"}h` }))} placeholder="Nenhuma necessidade selecionada" />
              </Field>
              <Field label="Turma / treinamento" required error={formErrors.tema}><Input value={form.tema} onChange={(e) => setField("tema", e.target.value)} placeholder="Ex.: Reciclagem de Crédito" /></Field>
              <Field label="Cliente" required error={formErrors.cliente}><Select value={form.cliente} onChange={(e) => setField("cliente", e.target.value)} options={clientesOptions.map((x) => ({ value: x, label: x }))} placeholder="Selecione o cliente" /></Field>
              {mostraRp && (
                <div style={{ display: "grid", gap: 6, minWidth: 0, alignContent: "start" }}>
                <Field
                  label="RP de origem (R&S)"
                  hint={rpSugestao && String(rpSugestao.rp_id) === String(form.rp_id) && !rpTocado.current
                    ? "Sugerida pela data de início e pelo nome: confirme se é a RP certa. Opcional."
                    : form.cliente
                      ? "RPs em andamento deste cliente. Ligar a turma à RP preenche o que estiver vazio e o Radar passa a conferir pelo vínculo. Opcional."
                      : "Escolha o cliente para ver as RPs dele. Opcional."}
                >
                  <Select
                    value={form.rp_id}
                    onChange={(e) => escolherRp(e.target.value)}
                    options={rpsLista.map((r) => ({
                      value: String(r.id),
                      label: `${r.sugerida ? "Sugerida, confirme · " : ""}${r.chamado || "sem chamado"} · ${r.cliente_nome || r.produto} · ${r.site}${r.cargo ? ` · ${r.cargo}` : ""} · ${r.setor === "ESTRATÉGICO" ? "Estratégica" : "Operacional"}${r.hcs ? ` · ${r.hcs} vaga(s)` : ""}${r.inicio_av ? ` · início ${formatDate(r.inicio_av)}` : ""}${r.turmas_vinculadas ? ` · ${r.turmas_vinculadas} turma(s) já ligada(s)` : ""}${r.fora_da_lista ? " (RP não está mais em andamento)" : ""}`,
                    }))}
                    placeholder={rpsLista.length ? "Sem RP de origem" : form.cliente && !rpTodosClientes ? "Nenhuma RP em andamento para este cliente" : "Nenhuma RP em andamento neste ambiente"}
                  />
                </Field>
                  {rpPreenchido && <div style={{ fontSize: 12, color: "#166534", fontWeight: 600 }}>{rpPreenchido}</div>}
                  {form.cliente && (rpOcultas > 0 || rpTodosClientes) && (
                    <label style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 8, fontSize: 12.5, color: "#475569", cursor: "pointer" }}>
                      <input type="checkbox" checked={rpTodosClientes} onChange={(e) => setRpTodosClientes(e.target.checked)} />
                      Mostrar RPs de outros clientes{!rpTodosClientes && rpOcultas > 0 ? ` (${rpOcultas} oculta${rpOcultas > 1 ? "s" : ""})` : ""}
                    </label>
                  )}
                  {form.cliente && rpsLista.length === 0 && !rpTodosClientes && rpOcultas === 0 && (
                    <div style={{ marginTop: 6, fontSize: 12, color: "#64748b" }}>Se a RP deste cliente não aparece, confira no R&S se ela está em andamento e ligada ao cliente (RPs sem cliente aparecem pelo nome do produto).</div>
                  )}
                </div>
              )}
              <Field label="Público"><Input value={form.publico} onChange={(e) => setField("publico", e.target.value)} placeholder="Ex.: Operação, onboarding, reciclagem" /></Field>
              <Field label="Instrutor" required error={formErrors.instrutor}><Select value={form.instrutor} disabled={isInstructor} onChange={(e) => setField("instrutor", e.target.value)} options={[...instrutores.map((x) => ({ value: x.nome, label: usuarioLabel(x) })), ...(form.instrutor && !instrutores.some((x) => x.nome === form.instrutor) ? [{ value: form.instrutor, label: form.instrutor }] : [])]} placeholder="Selecione o instrutor" /></Field>
              <Field label="Instrutores adicionais" hint={isInstructor ? "Quem cadastra a lista é a coordenação. Todos os instrutores da turma preenchem a chamada, o diário e a rotina e recebem as horas cheias." : "Opcional — para ações com mais de um instrutor, como a TBT. Todos veem a turma, preenchem chamada, diário e rotina e recebem as horas cheias."}>
                {isInstructor ? (
                  <div style={chipsWrap}>{form.instrutores_adicionais.length ? form.instrutores_adicionais.map((n) => <span key={n} style={chipStyle}>{n}</span>) : <span style={{ color: "#94a3b8", fontSize: 13 }}>Nenhum</span>}</div>
                ) : (
                  <>
                    <Select value="" onChange={(e) => { const v = e.target.value; if (v) setField("instrutores_adicionais", [...form.instrutores_adicionais, v]); }}
                      options={instrutores.filter((x) => x.nome !== form.instrutor && !form.instrutores_adicionais.includes(x.nome)).map((x) => ({ value: x.nome, label: usuarioLabel(x) }))} placeholder="+ Adicionar instrutor" />
                    {form.instrutores_adicionais.length > 0 && (
                      <div style={chipsWrap}>
                        {form.instrutores_adicionais.map((n) => (
                          <span key={n} style={chipStyle}>{n}
                            <button type="button" aria-label={`Remover ${n}`} style={chipRemove} onClick={() => setField("instrutores_adicionais", form.instrutores_adicionais.filter((x) => x !== n))}>×</button>
                          </span>
                        ))}
                      </div>
                    )}
                  </>
                )}
              </Field>
              <Field label="Supervisor"><Select value={form.supervisor} disabled={perfil === "supervisor"} onChange={(e) => setField("supervisor", e.target.value)} options={supervisores.map((x) => ({ value: x.nome, label: usuarioLabel(x) }))} placeholder="Selecione o supervisor" /></Field>
            </FormSection>

            <FormSection step="2" title="Cronograma / Local" hint="Quando acontece, carga horária e onde (sala ou local externo).">
              <Field label="Carga horária"><Input value={form.carga_horaria} onChange={(e) => setField("carga_horaria", e.target.value)} placeholder="Ex.: 20h" /></Field>
              <Field label="Treinandos previstos"><Input type="number" min="0" value={form.participantes} onChange={(e) => setField("participantes", e.target.value)} placeholder="Quantidade prevista" /></Field>
              <Field label="Data de início" required error={formErrors.data_inicio}><Input type="date" value={form.data_inicio} onChange={(e) => setField("data_inicio", e.target.value)} /></Field>
              <Field label="Data de fim" required error={formErrors.data_fim}><Input type="date" value={form.data_fim} onChange={(e) => setField("data_fim", e.target.value)} /></Field>
              <Field label="Modalidade" required error={formErrors.modalidade}><Select value={form.modalidade} onChange={(e) => setField("modalidade", e.target.value)} options={[{ value: "online", label: "Online" }, { value: "presencial", label: "Presencial" }]} placeholder="Selecione a modalidade" /></Field>
              <Field label="Horário de início" hint="Opcional — informe para o cronograma calcular a carga horária diária automaticamente."><Input type="time" value={form.hora_inicio} onChange={(e) => setField("hora_inicio", e.target.value)} /></Field>
              <Field label="Horário de fim" error={formErrors.hora_fim}><Input type="time" value={form.hora_fim} onChange={(e) => setField("hora_fim", e.target.value)} /></Field>
              <Field
                label="Reserva de sala"
                hint={
                  form.modalidade === "online"
                    ? "Não se aplica a turma online."
                    : resumoSalas
                      ? `${resumoSalas.livres} de ${resumoSalas.total} salas livres nesse período e horário${resumoSalas.retroativa ? " (turma já encerrada: conflito só avisa, não bloqueia)" : ""}.`
                      : "Informe datas e horário para ver só as salas livres. Verifica conflito com turmas de qualquer cliente."
                }
              >
                <Select
                  value={form.sala_id}
                  disabled={form.modalidade === "online"}
                  onChange={(e) => setField("sala_id", e.target.value)}
                  options={[...opcoesSala, { value: "outro", label: "Outro local (fora do catálogo)" }]}
                  placeholder="Sem reserva de sala"
                />
              </Field>
              {form.sala_id === "outro" && form.modalidade !== "online" && (
                <Field label="Qual local?" required error={formErrors.sala_outro_local}>
                  <Input value={form.sala_outro_local} onChange={(e) => setField("sala_outro_local", e.target.value)} placeholder="Ex.: Auditório do cliente" />
                </Field>
              )}
            </FormSection>

            <FormSection step="3" title="Classificação / observações" hint="Subdivisão para comprovação de horas, status da turma e notas livres.">
              <Field label="Subdivisão / subtipo" hint="Usado para comprovação de horas por subdivisão (ex.: MPT). Selecione &quot;Avaliação Técnica&quot; para habilitar a Presença Nominal/Reembolso de Transporte.">
                <Select value={form.subtipo} onChange={(e) => setField("subtipo", e.target.value)} options={opcoesSubtipo(subtipos, form.subtipo)} placeholder="Sem subdivisão" />
              </Field>
              <Field label="Status"><Select value={form.status} onChange={(e) => setField("status", e.target.value)} options={Object.entries(STATUS).map(([value, x]) => ({ value, label: x.label }))} placeholder="Selecione o status" /></Field>
              <Field label="Observações"><textarea value={form.descricao} onChange={(e) => setField("descricao", e.target.value)} placeholder="Informações complementares" style={{ ...inputStyle, minHeight: 92, resize: "vertical" }} /></Field>
            </FormSection>

            <div style={modalFooter}><span style={requiredFooter}>A necessidade de treinamento é opcional.</span><div style={{ display: "flex", gap: 10 }}><button type="button" disabled={saving} style={secondaryButton} onClick={() => setModalOpen(false)}>Cancelar</button><button type="submit" disabled={saving} style={createButton}>{saving ? "Salvando..." : editingId ? "Salvar alterações" : "Criar turma"}</button></div></div>
          </form>
        </Modal>
      )}
      </main>
    </PortalShell>
  );
}

const page = { minHeight: "100vh", padding: "28px clamp(18px, 3vw, 42px) 48px", maxWidth: 1500, margin: "0 auto", boxSizing: "border-box" };
const createButton = { border: 0, background: "#fff", color: "#1d4ed8", borderRadius: 12, padding: "12px 17px", fontWeight: 850, fontSize: 13, cursor: "pointer", boxShadow: "0 8px 20px rgba(0,0,0,.12)", whiteSpace: "nowrap" };
const createButtonSmall = { ...createButton, background: "#1d4ed8", color: "#fff", marginTop: 10 };
const btnNovo = { height: 36, padding: "0 16px", borderRadius: 10, border: 0, background: colors.accent, color: "#fff", fontWeight: 800, fontSize: 13, cursor: "pointer", whiteSpace: "nowrap" };
const kpiGrid = { display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(210px,1fr))", gap: 12, margin: "16px 0" };
const actionStrip = { display: "flex", alignItems: "center", justifyContent: "space-between", gap: 16, padding: "15px 18px", background: "#fff", border: "1px solid #e5e7eb", borderRadius: 18, marginBottom: 16 };
const stripEyebrow = { display: "block", fontSize: 10, fontWeight: 850, color: "#94a3b8", letterSpacing: ".08em" };
const stripTitle = { display: "block", marginTop: 3, fontSize: 14, color: "#0f172a" };
const stripMeta = { fontSize: 12, color: "#64748b", marginTop: 2, display: "block" };
const stripButton = { border: 0, background: "#eff6ff", color: "#1d4ed8", borderRadius: 10, padding: "9px 12px", fontWeight: 800, cursor: "pointer" };
const toolbarCard = { background: "#fff", border: "1px solid #e5e7eb", borderRadius: 20, padding: 18, marginBottom: 14 };
const toolbarTop = { display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, marginBottom: 15 };
const sectionTitle = { margin: 0, fontSize: 18, fontWeight: 850, color: "#0f172a", letterSpacing: "-.02em" };
const sectionSubtitle = { margin: "3px 0 0", color: "#94a3b8", fontSize: 12 };
const mineToggle = (active) => ({ border: `1px solid ${active ? "#bfdbfe" : "#e2e8f0"}`, background: active ? "#eff6ff" : "#fff", color: active ? "#1d4ed8" : "#475569", borderRadius: 10, padding: "8px 11px", fontWeight: 800, cursor: "pointer" });
// Barra de ações em lote (Pacote 3, 16/09/2026) — aparece só em modo de
// seleção múltipla, acima da lista de cartões.
const selectionBar = { display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap", marginTop: 14, padding: "10px 14px", borderRadius: 14, background: "#eff6ff", border: "1px solid #bfdbfe" };
const selectionCount = { fontSize: 13, fontWeight: 800, color: "#1d4ed8" };
const filtersGrid = { display: "grid", gridTemplateColumns: "minmax(240px,2fr) repeat(3,minmax(145px,1fr))", gap: 9 };
const searchWrap = { display: "flex", alignItems: "center", gap: 8, padding: "0 12px", height: 40, border: "1px solid #e2e8f0", borderRadius: 11, background: "#f8fafc", color: "#64748b" };
const searchInput = { width: "100%", border: 0, outline: 0, background: "transparent", fontSize: 13, color: "#0f172a" };
const card = { background: "#fff", border: "1px solid #e5e7eb", borderRadius: 20, padding: "17px 19px", boxShadow: "0 5px 18px rgba(15,23,42,.035)" };
const cardTop = { display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 14 };
const clientMark = { width: 38, height: 38, borderRadius: 12, display: "grid", placeItems: "center", background: "#eef2ff", color: "#4338ca", fontWeight: 900, flexShrink: 0 };
const clientName = { fontSize: 10, fontWeight: 850, color: "#64748b", textTransform: "uppercase", letterSpacing: ".08em" };
const cardTitle = { margin: "3px 0 0", fontSize: 17, color: "#0f172a", letterSpacing: "-.02em" };
const statusBadge = { borderRadius: 999, padding: "6px 9px", fontSize: 11, fontWeight: 850, whiteSpace: "nowrap" };
const needLine = { display: "flex", gap: 9, alignItems: "center", marginTop: 14, padding: "10px 12px", borderRadius: 12, background: "#faf5ff", border: "1px solid #ede9fe" };
const needCaption = { display: "block", fontSize: 9, fontWeight: 800, textTransform: "uppercase", letterSpacing: ".07em", color: "#8b5cf6" };
const needText = { display: "block", marginTop: 1, fontSize: 12, color: "#4c1d95" };
// auto-fit (não repeat(4) fixo): o 5º item opcional (Sala, quando a turma
// tem sala reservada) precisa caber sem espremer as outras 4 colunas.
const metricsRow = { display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(110px,1fr))", gap: 10, marginTop: 15 };
const metricLabel = { display: "block", fontSize: 10, color: "#94a3b8", marginBottom: 3 };
// Ocupação da sala (Pacote 3, 16/09/2026): previstos vs. capacidade
// cadastrada — reaproveita a paleta semântica success/warning/danger já
// usada no resto do sistema (não é cor "inventada").
const ocupacaoPill = { display: "inline-block", marginLeft: 6, borderRadius: 999, padding: "1px 7px", fontSize: 10, fontWeight: 800 };
const ocupacaoPillOk = { background: colors.successLight, color: colors.successText };
const ocupacaoPillAtencao = { background: colors.warningLight, color: colors.warningText };
const ocupacaoPillEstourou = { background: colors.dangerLight, color: colors.dangerText };
const cardSelecionado = { border: "1.5px solid #2563eb", boxShadow: "0 0 0 3px rgba(37,99,235,.12)" };
const cardCheckbox = { width: 18, height: 18, marginRight: 2, cursor: "pointer", flexShrink: 0, accentColor: "#2563eb" };
const progressHeader = { display: "flex", justifyContent: "space-between", fontSize: 10, color: "#64748b", marginBottom: 5 };
const progressTrack = { height: 5, borderRadius: 999, background: "#e2e8f0", overflow: "hidden" };
const progressBar = { height: "100%", borderRadius: 999, background: "#2563eb" };
const cardBottom = { display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, marginTop: 16, paddingTop: 13, borderTop: "1px solid #f1f5f9" };
const ownerLine = { display: "flex", flexWrap: "wrap", gap: 7, color: "#64748b", fontSize: 11 };
const cardActions = { display: "flex", gap: 7, alignItems: "center", flexWrap: "wrap", justifyContent: "flex-end" };
const primarySmall = { border: 0, background: "#1d4ed8", color: "#fff", borderRadius: 9, padding: "8px 11px", fontWeight: 800, fontSize: 11, cursor: "pointer" };
const chipsWrap = { display: "flex", flexWrap: "wrap", gap: 6, marginTop: 8 };
const chipStyle = { display: "inline-flex", alignItems: "center", gap: 6, background: "#dbeafe", color: "#1e3a8a", borderRadius: 999, padding: "5px 6px 5px 11px", fontWeight: 650, fontSize: 12.5 };
const chipRemove = { border: 0, background: "#fff", color: "#1e3a8a", borderRadius: "50%", width: 18, height: 18, lineHeight: "16px", fontSize: 13, cursor: "pointer", padding: 0 };
const ghostButton = { border: "1px solid #e2e8f0", background: "#fff", color: "#475569", borderRadius: 9, padding: "8px 10px", fontWeight: 750, fontSize: 11, cursor: "pointer" };
const dangerGhost = { ...ghostButton, color: "#b91c1c", borderColor: "#fecaca" };
const emptyState = { display: "grid", placeItems: "center", gap: 7, minHeight: 260, background: "#fff", border: "1px dashed #cbd5e1", borderRadius: 20, color: "#64748b", textAlign: "center", padding: 24 };
const emptyIcon = { width: 52, height: 52, borderRadius: 16, display: "grid", placeItems: "center", background: "#eff6ff", fontSize: 23, marginBottom: 4 };
const spinner = { width: 22, height: 22, borderRadius: "50%", border: "3px solid #dbeafe", borderTopColor: "#2563eb", animation: "spin 1s linear infinite" };
const alertError = { margin: "12px 0", padding: "11px 13px", borderRadius: 12, background: "#fef2f2", border: "1px solid #fecaca", color: "#991b1b", fontSize: 12, fontWeight: 700 };
const alertSuccess = { margin: "12px 0", padding: "11px 13px", borderRadius: 12, background: "#ecfdf5", border: "1px solid #a7f3d0", color: "#047857", fontSize: 12, fontWeight: 700 };
const modalBackdrop = { position: "fixed", inset: 0, zIndex: 1000, display: "grid", placeItems: "center", padding: 18, background: "rgba(15,23,42,.62)", backdropFilter: "blur(5px)" };
const modalBox = { width: "min(940px,100%)", maxHeight: "min(92vh,900px)", overflow: "auto", background: "#fff", borderRadius: 24, boxShadow: "0 30px 80px rgba(0,0,0,.28)" };
const modalHeader = { display: "flex", justifyContent: "space-between", gap: 16, padding: "22px 24px 17px", borderBottom: "1px solid #eef2f7", position: "sticky", top: 0, background: "rgba(255,255,255,.96)", backdropFilter: "blur(8px)", zIndex: 2 };
const modalEyebrow = { fontSize: 10, fontWeight: 850, color: "#6366f1", letterSpacing: ".1em", textTransform: "uppercase" };
const modalTitle = { margin: "3px 0 0", fontSize: 21, color: "#0f172a" };
const modalSubtitle = { margin: "4px 0 0", fontSize: 12, color: "#64748b" };
const closeButton = { width: 34, height: 34, borderRadius: 10, border: "1px solid #e2e8f0", background: "#fff", fontSize: 22, lineHeight: 1, color: "#64748b", cursor: "pointer" };
const requiredNotice = { display: "flex", gap: 11, margin: "18px 24px 0", padding: "12px 13px", borderRadius: 13, background: "#f5f3ff", border: "1px solid #ddd6fe", color: "#4c1d95" };
const optionalNotice = { ...requiredNotice, background: '#f8fafc', border: `1px solid ${colors.border}` };
const noticeIcon = { width: 32, height: 32, borderRadius: 10, display: "grid", placeItems: "center", background: "#ede9fe", flexShrink: 0 };
const formGrid = { display: "grid", gridTemplateColumns: "repeat(2,minmax(0,1fr))", gap: 14 };
// Blocos do formulário de turma (Pacote 3, 16/09/2026): Identificação →
// Cronograma/Local → Classificação/observações. Cada bloco é a mesma grid
// de sempre, só com um cabeçalho numerado e um traço separador acima.
const formSection = { padding: "20px 24px", borderTop: "1px solid #eef2f7" };
const formSectionHeader = { display: "flex", gap: 12, alignItems: "flex-start", marginBottom: 15 };
const formSectionBadge = { width: 26, height: 26, borderRadius: "50%", background: colors.primaryLight, color: colors.primary, fontWeight: 900, fontSize: 12, display: "grid", placeItems: "center", flexShrink: 0 };
const formSectionTitle = { margin: 0, fontSize: 14, fontWeight: 850, color: "#0f172a" };
const formSectionHint = { margin: "2px 0 0", fontSize: 11, color: "#94a3b8" };
const fieldWrap = { display: "grid", gap: 6, minWidth: 0, alignContent: "start" };
const fieldLabel = { fontSize: 11, fontWeight: 800, color: "#334155" };
const fieldHint = { fontSize: 10, color: "#94a3b8", lineHeight: 1.4 };
const fieldError = { fontSize: 10, color: "#dc2626", fontWeight: 700 };
const inputStyle = { width: "100%", height: 40, boxSizing: "border-box", border: "1px solid #dbe2ea", borderRadius: 10, background: "#f8fafc", color: "#0f172a", padding: "0 11px", outline: "none", fontSize: 12.5 };
const modalFooter = { display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, padding: "15px 24px 20px", borderTop: "1px solid #eef2f7" };
const requiredFooter = { fontSize: 10, color: "#94a3b8" };
const secondaryButton = { border: "1px solid #dbe2ea", background: "#fff", color: "#475569", borderRadius: 10, padding: "10px 14px", fontWeight: 800, cursor: "pointer" };
