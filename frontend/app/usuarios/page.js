"use client";

import { useEffect, useMemo, useState } from "react";
import PortalShell from "../../components/PortalShell";
import PageHero    from "../../components/PageHero";
import StatCard    from "../../components/StatCard";
import { apiFetch, apiDownload, getStoredUser, hasSomeRole } from "../../services/api";
import { colors, chart } from "../../lib/theme";
import { erroDeSenha } from "../../lib/politicaSenha";

/* ═══════════════════════════════════════════════
   UTILITÁRIOS
═══════════════════════════════════════════════ */
function fmt(n) { return new Intl.NumberFormat("pt-BR").format(Number(n || 0)); }

function iniciais(nome) {
  const p = String(nome || "").trim().split(/\s+/).filter(Boolean);
  if (p.length >= 2) return (p[0][0] + p[p.length - 1][0]).toUpperCase();
  return (p[0]?.[0] || "?").toUpperCase();
}

function normalizarClientes(valor) {
  if (!valor) return [];
  return String(valor).split(",").map((s) => s.trim()).filter(Boolean);
}

/* ── Cor por perfil (Pacote 3 — redesign, 16/09/2026) ──────────────────────
   Antes: cada linha desta tela carregava até 5 elementos coloridos
   diferentes (avatar, badge de perfil, chips de operação, status, botões
   de ação), com uma paleta de ~50 cores distintas usadas só nessa tela —
   cada bg/text/avatar escolhido a dedo, perfil por perfil, sem reaproveitar
   nenhum padrão do resto do sistema.

   Agora: 1 tom por perfil, escolhido da paleta categórica que já existe em
   lib/theme.js (`chart`) — a mesma que o design-system.md recomenda para
   "métricas sem semântica de bom/ruim". O bg claro do badge/avatar não é
   mais um hex escolhido à parte: é derivado do próprio tom (corBadge),
   então um perfil = uma cor, em vez de três. */
const PERFIL_TOM = {
  coordenador: chart.blue,
  supervisor: chart.purple,
  superintendente: chart.orange,
  instrutor: chart.teal,
  coaching: chart.pink,
  metodologia: chart.cyan,
  // Ajuste pós-entrega do Pacote Salas (15/09/2026): o perfil já existia no
  // backend desde a Fase 1 (authorizeRoles em várias rotas já aceitava
  // "assistente_treinamento"), mas não dava pra criar um usuário com esse
  // perfil pela tela — faltava aqui.
  assistente_treinamento: chart.orange,
  // Produção de conteúdo (22/10/2026).
  analista_conteudo: "#65a30d",
  treinando: colors.neutral,
  // Fase 1 (unificação de cadastro de usuários, 22/09/2026): usuários do
  // módulo R&S (hoje só criados/vistos em RS → Configurações) passam a
  // aparecer também aqui — mesma tabela `usuarios`, sem migração de dados,
  // só faltava a tela reconhecer esses dois perfis. Tons novos (não fazem
  // parte da paleta `chart`, que já não tinha mais cor livre sem repetir).
  coordenador_rs: "#4f46e5",
  gestor_rs: "#a16207",
  // Núcleo de Saúde Psicossocial (06/11/2026) — módulo independente, perfis próprios.
  coordenador_nusp: "#0f766e",
  analista_nusp: "#0891b2",
  gestor_nusp: "#7c3aed",
  coordenador_rh: "#be185d",
  analista_rh: "#db2777",
  gestor_rh: "#9333ea",
  cliente_rh: "#0e7490",
};
function tomPerfil(perfil) {
  return PERFIL_TOM[String(perfil || "").toLowerCase()] || colors.neutral;
}
function hexParaRgba(hex, alpha) {
  const limpo = String(hex || "").replace("#", "");
  const bigint = parseInt(limpo.length === 3 ? limpo.split("").map((c) => c + c).join("") : limpo, 16);
  const r = (bigint >> 16) & 255, g = (bigint >> 8) & 255, b = bigint & 255;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}
// Badge único reaproveitado em qualquer lugar da tela que precise mostrar
// "cor por perfil" (badge de perfil, distribuição, legenda) — sempre a
// mesma fórmula (bg = tom a 14% de opacidade, texto = tom sólido).
function corBadge(tom) {
  return { bg: hexParaRgba(tom, 0.14), text: tom, border: `1px solid ${hexParaRgba(tom, 0.32)}` };
}
function perfilCor(perfil) {
  const tom = tomPerfil(perfil);
  return { ...corBadge(tom), avatar: tom };
}

const PERFIL_LABEL = {
  coordenador: "Coordenador", supervisor: "Supervisor", instrutor: "Instrutor",
  treinando: "Treinando", superintendente: "Superintendente",
  coaching: "Coaching", metodologia: "Metodologia",
  assistente_treinamento: "Assistente de Treinamento",
  analista_conteudo: "Analista de Conteúdo",
  // Fase 1 — ver nota em PERFIL_TOM.
  coordenador_rs: "Coordenador R&S",
  gestor_rs: "Gestor R&S",
  coordenador_nusp: "Coordenador do Núcleo",
  analista_nusp: "Analista do Núcleo",
  gestor_nusp: "Gestor do Núcleo",
  coordenador_rh: "Coordenador do RH",
  analista_rh: "Analista do RH",
  gestor_rh: "Gestor do RH",
  cliente_rh: "Cliente (RH)",
};

/* ── Opções fixas ── */
const PERFIL_OPTIONS = [
  { value: "coordenador",     label: "Coordenador"     },
  { value: "supervisor",      label: "Supervisor"       },
  { value: "instrutor",       label: "Instrutor"        },
  { value: "treinando",       label: "Treinando"        },
  { value: "superintendente", label: "Superintendente"  },
  { value: "coaching",        label: "Coaching"         },
  { value: "metodologia",     label: "Metodologia"      },
  { value: "assistente_treinamento", label: "Assistente de Treinamento" },
  { value: "analista_conteudo", label: "Analista de Conteúdo" },
  // Fase 1 (22/09/2026) — ver nota em PERFIL_TOM.
  { value: "coordenador_rs",  label: "Coordenador R&S"  },
  { value: "gestor_rs",       label: "Gestor R&S"       },
  // Núcleo de Saúde Psicossocial (06/11/2026)
  { value: "coordenador_nusp", label: "Coordenador do Núcleo" },
  { value: "analista_nusp",    label: "Analista do Núcleo"    },
  { value: "gestor_nusp",      label: "Gestor do Núcleo"      },
  { value: "coordenador_rh",   label: "Coordenador do RH"     },
  { value: "analista_rh",      label: "Analista do RH"        },
  { value: "gestor_rh",        label: "Gestor do RH"          },
  { value: "cliente_rh",       label: "Cliente (RH): vê só as pesquisas liberadas" },
];

// Fase 1 (padronização de gestão de usuários, 22/09/2026): espelho, só
// para a interface (mostrar/esconder opção no formulário), do
// PERFIL_ESCOPOS que já manda de verdade no backend
// (backend/src/lib/perfilScope.js) — quem decide o que é aceito é sempre a
// API; isto aqui só evita oferecer no dropdown um perfil que o backend vai
// recusar. Um perfil ausente daqui (coordenador, supervisor,
// superintendente) continua vendo o dropdown inteiro, sem restrição.
const PERFIL_ESCOPOS_UI = {
  coordenador_rs: ["coordenador_rs", "gestor_rs"],
  metodologia: ["metodologia"],
  coordenador_nusp: ["coordenador_nusp", "analista_nusp", "gestor_nusp"],
  coordenador_rh: ["coordenador_rh", "analista_rh", "gestor_rh", "cliente_rh"],
};
// Espelha deleteMiddlewares de /api/usuarios no backend: Supervisor edita mas
// não exclui — antes o botão aparecia e o servidor respondia 403.
function perfilPodeExcluirUsuario() {
  const perfil = String(getStoredUser()?.perfil || "").toLowerCase();
  return ["coordenador", "superintendente", "coordenador_rs", "metodologia", "coordenador_nusp", "coordenador_rh", "super_admin"].includes(perfil);
}
// Varredura 13/11/2026 (C1): contas do Núcleo/RH só são criadas pelo coordenador do próprio módulo (ou super_admin) e o
// Supervisor só cria 4 perfis. Espelho de backend/src/lib/perfilScope.js — quem decide é sempre a API.
const PERFIS_MODULO_PRIVADO_UI = ["coordenador_nusp", "analista_nusp", "gestor_nusp", "coordenador_rh", "analista_rh", "gestor_rh", "cliente_rh", "coordenador_rs", "gestor_rs", "metodologia"];
const PERFIS_DO_SUPERVISOR_UI = ["instrutor", "treinando", "assistente_treinamento", "analista_conteudo"];
function escopoPerfilDoUsuarioLogado() {
  const usuario = getStoredUser();
  const perfil = String(usuario?.perfil || "").toLowerCase();
  if (PERFIL_ESCOPOS_UI[perfil]) return PERFIL_ESCOPOS_UI[perfil];
  if (perfil === "super_admin") return null;
  if (perfil === "supervisor") return PERFIS_DO_SUPERVISOR_UI;
  return PERFIL_OPTIONS.map((p) => p.value).filter((v) => !PERFIS_MODULO_PRIVADO_UI.includes(v));
}

/* ═══════════════════════════════════════════════
   AVATAR
═══════════════════════════════════════════════ */
function Avatar({ nome, perfil, size = 38 }) {
  const cor = perfilCor(perfil);
  return (
    <div style={{
      width: size, height: size, borderRadius: "50%",
      background: cor.avatar,
      display: "flex", alignItems: "center", justifyContent: "center",
      flexShrink: 0,
      fontSize: size * 0.38, fontWeight: 800, color: "#fff",
      letterSpacing: "-.02em",
    }}>
      {iniciais(nome)}
    </div>
  );
}

/* ═══════════════════════════════════════════════
   TOGGLE ATIVO
═══════════════════════════════════════════════ */
function ToggleAtivo({ ativo, onChange, loading }) {
  const isAtivo = String(ativo) === "1";
  return (
    <button
      onClick={onChange}
      disabled={loading}
      style={{
        display: "inline-flex", alignItems: "center", gap: 6,
        padding: "5px 12px", borderRadius: 999, cursor: loading ? "wait" : "pointer",
        border: `1.5px solid ${isAtivo ? "#86efac" : "#fca5a5"}`,
        background: isAtivo ? colors.successLight : colors.dangerLight,
        color: isAtivo ? colors.successText : colors.dangerText,
        fontWeight: 800, fontSize: 12, transition: "all .15s",
        opacity: loading ? .6 : 1,
      }}
    >
      <span style={{
        width: 8, height: 8, borderRadius: "50%",
        background: isAtivo ? colors.success : colors.danger,
        flexShrink: 0,
      }} />
      {isAtivo ? "Ativo" : "Inativo"}
    </button>
  );
}

/* ═══════════════════════════════════════════════
   BARRA DE DISTRIBUIÇÃO DE PERFIS
═══════════════════════════════════════════════ */
function BarraDistribuicao({ usuarios }) {
  const total = usuarios.length || 1;
  const grupos = PERFIL_OPTIONS.map((p) => ({
    ...p,
    count: usuarios.filter((u) => String(u.perfil || "").toLowerCase() === p.value).length,
    cor: perfilCor(p.value),
  })).filter((g) => g.count > 0);

  return (
    <div style={barraWrap}>
      <div style={barraTitulo}>Distribuição por perfil</div>
      <div style={barraTrack}>
        {grupos.map((g) => (
          <div
            key={g.value}
            title={`${g.label}: ${g.count}`}
            style={{
              flex: g.count, minWidth: 6, height: "100%",
              background: g.cor.avatar,
              transition: "flex .3s",
            }}
          />
        ))}
      </div>
      <div style={barraLegenda}>
        {grupos.map((g) => (
          <span key={g.value} style={barraLegendaItem}>
            <span style={{ width: 8, height: 8, borderRadius: "50%", background: g.cor.avatar, flexShrink: 0 }} />
            {g.label} ({g.count})
          </span>
        ))}
      </div>
    </div>
  );
}

/* ═══════════════════════════════════════════════
   PAINEL DE ALERTAS
═══════════════════════════════════════════════ */
function PainelAlertas({ kpis, onFiltrar }) {
  const alertas = [];

  if (kpis.semOperacao > 0)
    alertas.push({
      icon: "⚠️", cor: colors.warningLight, borda: "#fed7aa",
      titulo: `${kpis.semOperacao} usuário${kpis.semOperacao !== 1 ? "s" : ""} sem operação`,
      desc: "Usuários sem operação vinculada não conseguem filtrar por cliente.",
      acao: "Filtrar", onClick: () => onFiltrar("sem-operacao"),
    });

  if (kpis.inativos > 0)
    alertas.push({
      icon: "🔴", cor: colors.dangerLight, borda: "#fca5a5",
      titulo: `${kpis.inativos} conta${kpis.inativos !== 1 ? "s" : ""} inativa${kpis.inativos !== 1 ? "s" : ""}`,
      desc: "Usuários inativos não conseguem fazer login no portal.",
      acao: "Ver inativos", onClick: () => onFiltrar("inativos"),
    });

  if (kpis.multiOperacao > 0)
    alertas.push({
      icon: "🔗", cor: "#eff6ff", borda: "#bfdbfe",
      titulo: `${kpis.multiOperacao} usuário${kpis.multiOperacao !== 1 ? "s" : ""} multioperação`,
      desc: "Esses usuários enxergam dados de múltiplas operações.",
      acao: null, onClick: null,
    });

  if (alertas.length === 0)
    alertas.push({
      icon: "✅", cor: colors.successLight, borda: "#bbf7d0",
      titulo: "Base organizada",
      desc: "Nenhuma pendência crítica encontrada nos usuários cadastrados.",
      acao: null, onClick: null,
    });

  return (
    <div style={alertasWrap}>
      {alertas.map((a, i) => (
        <div key={i} style={{ ...alertaCard, background: a.cor, border: `1px solid ${a.borda}` }}>
          <span style={alertaIcon}>{a.icon}</span>
          <div style={{ flex: 1 }}>
            <div style={alertaTitulo}>{a.titulo}</div>
            <div style={alertaDesc}>{a.desc}</div>
          </div>
          {a.acao && (
            <button style={alertaBtn} onClick={a.onClick}>{a.acao}</button>
          )}
        </div>
      ))}
    </div>
  );
}

/* ═══════════════════════════════════════════════
   MODAL CRIAR / EDITAR
═══════════════════════════════════════════════ */
function emptyForm() {
  return {
    nome: "", email: "", senha: "", perfil: "", cliente: "",
    ativo: "1", troca_senha_obrigatoria: "1",
    // Cadastro único de pessoas (Fase 2, item 2 — 28/09/2026): CPF opcional,
    // qualquer perfil — quando preenchido, o backend liga esta conta à
    // pessoa correspondente (cria se não existir). `usuarios` não guarda
    // CPF nenhum, então ao editar uma conta já vinculada este campo volta
    // vazio (não hoje mostramos o CPF já vinculado) — deixar em branco não
    // desfaz nem altera um vínculo já existente.
    cpf: "",
  };
}

function ModalUsuario({ modo, usuario, clientes, perfisPermitidos, onSalvar, onFechar }) {
  // Ao editar, o perfil atual da pessoa sempre aparece no seletor (senão ele ficaria em branco e a API recusaria o salvar).
  const opcoesPerfil = perfisPermitidos
    ? PERFIL_OPTIONS.filter((p) => perfisPermitidos.includes(p.value) || (modo === "editar" && p.value === usuario?.perfil))
    : PERFIL_OPTIONS;

  const [form,     setForm]     = useState(() => {
    if (modo === "editar" && usuario) {
      return { ...emptyForm(), ...usuario,
        ativo: String(usuario.ativo ?? "1"),
        troca_senha_obrigatoria: String(usuario.troca_senha_obrigatoria ?? "1"),
        senha: "",
      };
    }
    const base = emptyForm();
    // Só uma opção possível (ex.: metodologia) — já vem selecionada.
    if (opcoesPerfil.length === 1) base.perfil = opcoesPerfil[0].value;
    return base;
  });
  const [salvando, setSalvando] = useState(false);
  const [erro,     setErro]     = useState("");

  function campo(k) { return (e) => setForm((p) => ({ ...p, [k]: e.target.value })); }

  async function salvar() {
    try {
      setSalvando(true); setErro("");
      // E-mail só é obrigatório ao criar: contas de treinando criadas pela
      // importação de turma entram por CPF/matrícula e não têm e-mail — antes
      // não dava para editar nem redefinir a senha delas por esta tela.
      if (!form.nome || !form.perfil || (modo === "criar" && !form.email))
        throw new Error(modo === "criar" ? "Nome, e-mail e perfil são obrigatórios." : "Nome e perfil são obrigatórios.");
      if (modo === "criar" && !form.senha)
        throw new Error("Senha é obrigatória para novos usuários.");
      if (form.perfil === "cliente_rh" && normalizarClientes(form.cliente).length === 0)
        throw new Error("Escolha o cliente deste acesso. Sem cliente, ele não vê nenhuma pesquisa.");

      const payload = {
        nome:    form.nome,
        ...(form.email ? { email: form.email } : {}),
        perfil:  form.perfil,
        cliente: form.cliente || "",
        ativo:   Number(form.ativo),
        troca_senha_obrigatoria: Number(form.troca_senha_obrigatoria),
      };
      if (form.senha) {
        const erroPadrao = erroDeSenha(form.senha);
        if (erroPadrao) throw new Error(erroPadrao);
        payload.senha = form.senha;
      }
      if (form.cpf && form.cpf.replace(/\D/g, "")) payload.cpf = form.cpf.replace(/\D/g, "");

      if (modo === "editar") {
        await apiFetch(`/usuarios/${usuario.id}`, { method: "PUT", body: JSON.stringify(payload) });
      } else {
        await apiFetch("/usuarios", { method: "POST", body: JSON.stringify(payload) });
      }
      onSalvar();
    } catch (e) {
      setErro(e.message || "Erro ao salvar usuário.");
    } finally {
      setSalvando(false);
    }
  }

  const clientesOptions = clientes.map((c) => c.nome || c).filter(Boolean).sort();

  return (
    <div style={overlay} onClick={(e) => e.target === e.currentTarget && onFechar()}>
      <div style={modal}>
        <div style={modalHeader}>
          <div>
            <div style={modalTitulo}>
              {modo === "criar" ? "Novo usuário" : `Editar — ${usuario?.nome}`}
            </div>
            <div style={modalSub}>
              {modo === "editar" ? "Deixe a senha em branco para mantê-la." : "Preencha todos os campos obrigatórios."}
            </div>
          </div>
          <button style={btnFechar} onClick={onFechar}>✕</button>
        </div>

        {erro && <div style={errBox}>{erro}</div>}

        <div style={modalGrid}>
          <MField label="Nome *" full>
            <input value={form.nome} onChange={campo("nome")} style={mInput} placeholder="Nome completo" />
          </MField>
          <MField label="E-mail *">
            <input type="email" value={form.email} onChange={campo("email")} style={mInput} placeholder="email@empresa.com" />
          </MField>
          <MField label={modo === "criar" ? "Senha *" : "Nova senha (opcional)"}>
            <input type="password" value={form.senha} onChange={campo("senha")} style={mInput} placeholder={modo === "criar" ? "Senha (8+ caracteres, com letra e número)" : "Em branco = manter"} />
          </MField>
          <MField label="Perfil *">
            <select value={form.perfil} onChange={campo("perfil")} style={mInput}>
              <option value="">Selecione…</option>
              {opcoesPerfil.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
            </select>
          </MField>
          <MField label="CPF (opcional)">
            <input
              value={form.cpf}
              onChange={campo("cpf")}
              style={mInput}
              placeholder="Somente números"
              maxLength={14}
            />
          </MField>

          <MField label={form.perfil === "cliente_rh" ? "Cliente que este acesso pode ver *" : "Operações vinculadas"} full>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 8 }}>
              {normalizarClientes(form.cliente).map((c) => (
                <span key={c} style={chipRemovivel}>
                  {c}
                  <button style={btnChipRemove} onClick={() => {
                    const lista = normalizarClientes(form.cliente).filter((x) => x !== c);
                    setForm((p) => ({ ...p, cliente: lista.join(", ") }));
                  }}>✕</button>
                </span>
              ))}
            </div>
            <select
              value=""
              onChange={(e) => {
                const val = e.target.value;
                if (!val) return;
                const lista = normalizarClientes(form.cliente);
                if (!lista.includes(val)) setForm((p) => ({ ...p, cliente: [...lista, val].join(", ") }));
              }}
              style={mInput}
            >
              <option value="">Adicionar operação…</option>
              {clientesOptions.filter((c) => !normalizarClientes(form.cliente).includes(c)).map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
          </MField>

          <MField label="Status">
            <select value={form.ativo} onChange={campo("ativo")} style={mInput}>
              <option value="1">Ativo</option>
              <option value="0">Inativo</option>
            </select>
          </MField>
          <MField label="Troca de senha obrigatória">
            <select value={form.troca_senha_obrigatoria} onChange={campo("troca_senha_obrigatoria")} style={mInput}>
              <option value="1">Sim</option>
              <option value="0">Não</option>
            </select>
          </MField>
        </div>

        <div style={modalFooter}>
          <button style={btnCancelar} onClick={onFechar}>Cancelar</button>
          <button style={btnSalvar} onClick={salvar} disabled={salvando}>
            {salvando ? "Salvando…" : modo === "criar" ? "Criar usuário" : "Salvar alterações"}
          </button>
        </div>
      </div>
    </div>
  );
}

function MField({ label, children, full = false }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 5, gridColumn: full ? "1 / -1" : "auto" }}>
      <span style={mLabel}>{label}</span>
      {children}
    </div>
  );
}

/* ═══════════════════════════════════════════════
   PÁGINA PRINCIPAL
═══════════════════════════════════════════════ */
/* ═══════════════════════════════════════════════
   CARTÃO DE USUÁRIO (visão em cartões — redesign 16/09/2026, restaurado
   em 14/10/2026). Mesmos dados da linha da tabela, reorganizados como
   cartão: avatar no topo, nome/e-mail, perfil, operações, vínculo e as
   mesmas ações no rodapé.
═══════════════════════════════════════════════ */
function UsuarioCard({
  usuario, vinculo, canEdit, canDelete,
  selectMode, selected, onToggleSelect,
  toggling, onToggleAtivo, onEditar,
  confirmandoExclusao, onIniciarExclusao, onExcluir, onCancelarExclusao,
}) {
  const clientesVinculados = normalizarClientes(usuario.cliente);
  const cor = perfilCor(usuario.perfil);
  return (
    <div style={{ ...cardUsuario, ...(selected ? cardUsuarioSelecionado : null) }}>
      <div style={cardUsuarioTop}>
        <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
          {selectMode && (
            <input
              type="checkbox"
              checked={!!selected}
              onChange={onToggleSelect}
              style={cardCheckbox}
              aria-label={`Selecionar ${usuario.nome}`}
            />
          )}
          <Avatar nome={usuario.nome} perfil={usuario.perfil} size={44} />
          <div style={{ minWidth: 0 }}>
            <div style={cardUsuarioNome} title={usuario.nome}>{usuario.nome}</div>
            <div style={cardUsuarioEmail} title={usuario.email || "Sem e-mail (login por CPF ou matrícula)"}>
              {usuario.email || "Sem e-mail"}
            </div>
          </div>
        </div>
        <span style={{ ...badgeBase, background: cor.bg, color: cor.text, flexShrink: 0 }}>
          {PERFIL_LABEL[String(usuario.perfil).toLowerCase()] || usuario.perfil || "—"}
        </span>
      </div>

      <div style={cardUsuarioMeio}>
        <div>
          <div style={cardUsuarioCaption}>Operações</div>
          {clientesVinculados.length ? (
            <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
              {clientesVinculados.map((c) => <span key={c} style={chipOp}>{c}</span>)}
            </div>
          ) : (
            <span style={{ fontSize: 12, color: "#94a3b8" }}>Sem operação</span>
          )}
        </div>
        {vinculo && (
          <div>
            <div style={cardUsuarioCaption}>Vínculo</div>
            <span style={{ fontSize: 12, color: "#334155" }}>{vinculo}</span>
          </div>
        )}
        {usuario.pessoa_id && (
          <a
            href={`/pessoas/${usuario.pessoa_id}`}
            title="Ver perfil completo"
            style={{ color: colors.accent, fontWeight: 700, fontSize: 11, textDecoration: "none" }}
          >
            Ver perfil completo
          </a>
        )}
      </div>

      <div style={cardUsuarioRodape}>
        <ToggleAtivo ativo={usuario.ativo} loading={toggling} onChange={onToggleAtivo} />
        <div style={{ display: "flex", gap: 6 }}>
          {canEdit && (
            <button style={btnAcao(colors.primaryLight, colors.primary)} onClick={onEditar}>Editar</button>
          )}
          {canDelete && (
            confirmandoExclusao ? (
              <>
                <button style={btnAcao(colors.dangerLight, colors.dangerText)} onClick={onExcluir}>Confirmar</button>
                <button style={btnAcao("#f1f5f9", "#64748b")} onClick={onCancelarExclusao}>Cancelar</button>
              </>
            ) : (
              <button style={btnAcao(colors.dangerLight, colors.dangerText)} onClick={onIniciarExclusao}>Excluir</button>
            )
          )}
        </div>
      </div>
    </div>
  );
}

export default function UsuariosPage() {
  const [usuarios,   setUsuarios]   = useState([]);
  const [clientes,   setClientes]   = useState([]);
  const [vinculos,   setVinculos]   = useState(new Map());
  const [loading,    setLoading]    = useState(true);
  const [erro,       setErro]       = useState("");
  const [toggling,   setToggling]   = useState(new Set());

  const [busca,       setBusca]       = useState("");
  const [filtroPerfil,setFiltroPerfil]= useState("todos");
  const [filtroExtra, setFiltroExtra] = useState(null); // "inativos" | "sem-operacao"

  // Paginação (Fase 1, 22/09/2026) — pedido do Ramon para o portal aguentar
  // "todos os usuários do portal" em banco sem virar uma lista infinita na
  // tela. Por ora é paginação client-side (sobre a lista já filtrada — os
  // KPIs e a barra de distribuição continuam olhando para a base inteira,
  // sem mudar comportamento), com 10/25/50 por página, à escolha.
  const [tamanhoPagina, setTamanhoPagina] = useState(10);
  const [paginaAtual,   setPaginaAtual]   = useState(1);

  const [modal,   setModal]   = useState(null);  // null | { modo: "criar"|"editar", usuario? }
  const [excluindo, setExcluindo] = useState(null);

  // Redesign de 16/09/2026 (restaurado em 14/10/2026): visão em lista ou em
  // cartões, seleção múltipla com ações em lote e exportação em Excel.
  const [viewMode, setViewMode] = useState("lista"); // "lista" | "cartoes"
  const [selectMode, setSelectMode] = useState(false);
  const [selecionados, setSelecionados] = useState(new Set());
  const [exportando, setExportando] = useState(false);
  const [processandoLote, setProcessandoLote] = useState(false);

  // Espelha o gate do backend (index.js, mount de /api/usuarios) — o botão só
  // aparece para quem a ação realmente vai funcionar.
  const usuarioLogado = useMemo(() => getStoredUser(), []);
  const canCreate = hasSomeRole(usuarioLogado, ["coordenador", "supervisor", "superintendente", "coordenador_rs", "metodologia", "coordenador_nusp", "coordenador_rh"]);
  const canEdit   = canCreate;
  const canDelete = perfilPodeExcluirUsuario();

  useEffect(() => { carregar(); }, []);

  // Qualquer mudança de filtro/busca/tamanho de página volta para a página 1
  // — evita cair numa página vazia depois de filtrar.
  useEffect(() => { setPaginaAtual(1); }, [busca, filtroPerfil, filtroExtra, tamanhoPagina]);

  async function carregar() {
    try {
      setLoading(true); setErro("");
      const [usuariosData, clientesData, treinamentosData] = await Promise.all([
        apiFetch("/usuarios").catch(() => []),
        // O coordenador do RH não lê /clientes (é do módulo de treinamento): cai para a lista de clientes do RH.
        apiFetch("/clientes").catch(() => apiFetch("/rh/clientes").then((r) => r?.clientes || []).catch(() => [])),
        apiFetch("/treinamentos").catch(() => []),
      ]);

      const listaU = Array.isArray(usuariosData)     ? usuariosData     : [];
      const listaT = Array.isArray(treinamentosData) ? treinamentosData : [];
      setUsuarios(listaU);
      setClientes(Array.isArray(clientesData) ? clientesData : []);

      // Vínculo instrutor — client-side, sem N+1
      const mapa = new Map();
      listaU.filter((u) => String(u.perfil).toLowerCase() === "instrutor").forEach((u) => {
        const nome = String(u.nome || "").trim().toLowerCase();
        const turmas = listaT.filter((t) => String(t.instrutor || "").trim().toLowerCase() === nome);
        if (turmas.length) {
          const label = turmas.slice(0, 2).map((t) => t.tema).join(", ")
            + (turmas.length > 2 ? ` +${turmas.length - 2}` : "");
          mapa.set(u.id, label);
        }
      });
      setVinculos(mapa);
    } catch (e) {
      setErro(e.message || "Erro ao carregar usuários.");
    } finally {
      setLoading(false);
    }
  }

  /* ── toggle ativo ── */
  async function toggleAtivo(item) {
    const novoAtivo = String(item.ativo) === "1" ? 0 : 1;
    setToggling((s) => new Set(s).add(item.id));
    try {
      await apiFetch(`/usuarios/${item.id}`, {
        method: "PUT", body: JSON.stringify({ ativo: novoAtivo }),
      });
      setUsuarios((prev) =>
        prev.map((u) => u.id === item.id ? { ...u, ativo: novoAtivo } : u)
      );
    } catch (e) { setErro(e.message || "Erro ao alterar status."); }
    finally { setToggling((s) => { const n = new Set(s); n.delete(item.id); return n; }); }
  }

  /* ── excluir ── */
  async function excluir(id) {
    try {
      await apiFetch(`/usuarios/${id}`, { method: "DELETE" });
      setUsuarios((prev) => prev.filter((u) => u.id !== id));
      setExcluindo(null);
    } catch (e) { setErro(e.message || "Erro ao excluir."); }
  }

  /* ── seleção múltipla e ações em lote ── */
  function toggleSelectMode() {
    setSelectMode((v) => !v);
    setSelecionados(new Set());
  }
  function toggleSelecionado(id) {
    setSelecionados((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }

  // Reaproveita o PUT /api/usuarios/:id (parcial, só "ativo") do toggle
  // individual, uma chamada por usuário — sem SQL de lote novo para uma ação
  // sensível. Cada chamada é independente: se alguma falhar, as outras valem
  // e a tela avisa quantas não foram alteradas.
  async function alterarStatusSelecionados(novoAtivo) {
    if (!canEdit || !selecionados.size) return;
    setProcessandoLote(true);
    try {
      const ids = [...selecionados];
      const resultados = await Promise.allSettled(ids.map((id) =>
        apiFetch(`/usuarios/${id}`, { method: "PUT", body: JSON.stringify({ ativo: novoAtivo }) })
      ));
      const okIds = ids.filter((_, i) => resultados[i].status === "fulfilled");
      setUsuarios((prev) => prev.map((u) => okIds.includes(u.id) ? { ...u, ativo: novoAtivo } : u));
      const falhas = ids.length - okIds.length;
      setErro(falhas ? `${falhas} usuário(s) não puderam ser alterados (sem permissão ou erro do servidor).` : "");
    } finally {
      setProcessandoLote(false);
    }
  }

  async function excluirSelecionados() {
    if (!canDelete || !selecionados.size) return;
    if (!window.confirm(`Excluir ${selecionados.size} usuário(s) selecionado(s)? Essa ação não pode ser desfeita.`)) return;
    setProcessandoLote(true);
    try {
      const ids = [...selecionados];
      const excluidos = [];
      for (const id of ids) {
        try {
          await apiFetch(`/usuarios/${id}`, { method: "DELETE" });
          excluidos.push(id);
        } catch (_) { /* segue com os demais */ }
      }
      setUsuarios((prev) => prev.filter((u) => !excluidos.includes(u.id)));
      setSelecionados(new Set());
      const falhas = ids.length - excluidos.length;
      setErro(falhas ? `${falhas} usuário(s) não puderam ser excluídos (sem permissão ou vínculos). Inative-os em vez de excluir.` : "");
    } finally {
      setProcessandoLote(false);
    }
  }

  // "Exportar Excel" leva o recorte atual (busca/filtros); com seleção, só os
  // selecionados. Sem filtro nenhum, exporta a base inteira.
  async function exportarUsuarios(apenasSelecionados) {
    setExportando(true);
    try {
      let ids = [];
      if (apenasSelecionados) ids = [...selecionados];
      else if (listaFiltrada.length !== usuarios.length && listaFiltrada.length <= 600) ids = listaFiltrada.map((u) => u.id);
      const query = ids.length ? `?ids=${ids.join(",")}` : "";
      await apiDownload(`/usuarios/exportar${query}`, "usuarios.xlsx");
    } catch (e) {
      setErro(e.message || "Erro ao exportar usuários.");
    } finally {
      setExportando(false);
    }
  }

  /* ── KPIs ── */
  const kpis = useMemo(() => {
    const total       = usuarios.length;
    const ativos      = usuarios.filter((u) => String(u.ativo) === "1").length;
    const inativos    = total - ativos;
    const semOperacao = usuarios.filter((u) => normalizarClientes(u.cliente).length === 0).length;
    const multiOp     = usuarios.filter((u) => normalizarClientes(u.cliente).length > 1).length;
    const metodologia = usuarios.filter((u) => String(u.perfil || "").toLowerCase() === "metodologia").length;
    return { total, ativos, inativos, semOperacao, multiOperacao: multiOp, metodologia };
  }, [usuarios]);

  /* ── lista filtrada ── */
  const listaFiltrada = useMemo(() => {
    const termo = busca.trim().toLowerCase();
    return usuarios.filter((u) => {
      const okPerfil = filtroPerfil === "todos"
        || String(u.perfil || "").toLowerCase() === filtroPerfil;
      const okExtra = !filtroExtra
        || (filtroExtra === "inativos"     && String(u.ativo) !== "1")
        || (filtroExtra === "sem-operacao" && normalizarClientes(u.cliente).length === 0);
      const okBusca = !termo
        || [u.nome, u.email, u.perfil].join(" ").toLowerCase().includes(termo);
      return okPerfil && okExtra && okBusca;
    });
  }, [usuarios, filtroPerfil, filtroExtra, busca]);

  const totalPaginas = Math.max(1, Math.ceil(listaFiltrada.length / tamanhoPagina));
  const paginaSegura = Math.min(paginaAtual, totalPaginas);
  const listaPaginada = useMemo(() => {
    const inicio = (paginaSegura - 1) * tamanhoPagina;
    return listaFiltrada.slice(inicio, inicio + tamanhoPagina);
  }, [listaFiltrada, paginaSegura, tamanhoPagina]);

  function onFiltrar(tipo) {
    setFiltroExtra((prev) => prev === tipo ? null : tipo);
    setFiltroPerfil("todos");
  }

  /* ── pills de perfil ── */
  const perfilPills = useMemo(() => {
    const counts = {};
    usuarios.forEach((u) => {
      const p = String(u.perfil || "").toLowerCase();
      counts[p] = (counts[p] || 0) + 1;
    });
    return [
      { key: "todos", label: `Todos (${usuarios.length})`, cor: "#64748b" },
      ...PERFIL_OPTIONS
        .filter((p) => counts[p.value] > 0)
        .map((p) => ({
          key:   p.value,
          label: `${PERFIL_LABEL[p.value] || p.label} (${counts[p.value]})`,
          cor:   perfilCor(p.value).avatar,
        })),
    ];
  }, [usuarios]);

  return (
    <PortalShell>
      <div style={{ marginBottom: 20 }}>
        <PageHero eyebrow="Governança" title="Usuários"
          subtitle="Gestão de acessos, perfis e operações vinculadas."
          actions={hasSomeRole(getStoredUser(), ["coordenador", "supervisor"]) ? (
            <a href="/usuarios/acessos" style={{ background: "#fff", color: "#0f172a", borderRadius: 10, padding: "9px 14px", fontWeight: 800, fontSize: 13, textDecoration: "none", whiteSpace: "nowrap" }}>
              Códigos de primeiro acesso
            </a>
          ) : null} />
      </div>

      {erro && <div style={errorBox}>{erro}</div>}

      {/* ── KPIs ── */}
      <div style={kpiGrid}>
        <StatCard title="Total"    value={fmt(kpis.total)}   subtitle="usuários cadastrados" accent={chart.blue}    />
        <StatCard title="Ativos"   value={fmt(kpis.ativos)}  subtitle="com acesso liberado"  accent={colors.success} />
        <StatCard title="Inativos" value={fmt(kpis.inativos)}
          subtitle="sem acesso" accent={kpis.inativos > 0 ? colors.danger : colors.neutral} />
        <StatCard title="Metodologia" value={fmt(kpis.metodologia)}  subtitle="acesso ao módulo"      accent={chart.cyan}    />
      </div>

      {/* ── Barra de distribuição ── */}
      <BarraDistribuicao usuarios={usuarios} />

      {/* ── Painel de alertas ── */}
      <PainelAlertas kpis={kpis} onFiltrar={onFiltrar} />

      {/* ── Pills de perfil ── */}
      <div style={pillRow}>
        {perfilPills.map(({ key, label, cor }) => {
          const ativo = filtroPerfil === key && !filtroExtra;
          return (
            <button key={key} onClick={() => { setFiltroPerfil(key); setFiltroExtra(null); }}
              style={{
                ...pill,
                background:   ativo ? cor : "#fff",
                color:        ativo ? "#fff" : "#475569",
                border:       `1.5px solid ${ativo ? cor : "#e2e8f0"}`,
                fontWeight:   ativo ? 800 : 600,
              }}>
              {label}
            </button>
          );
        })}
        {filtroExtra && (
          <button onClick={() => setFiltroExtra(null)} style={{ ...pill, background: colors.warningLight, color: colors.warningText, border: `1.5px solid #fed7aa` }}>
            ✕ {filtroExtra === "inativos" ? "Inativos" : "Sem operação"}
          </button>
        )}
      </div>

      {/* ── Barra de controle: card único com busca, alternância lista/cartões,
           seleção em lote, exportação e novo usuário ── */}
      <div style={toolbarCard}>
        <div style={controlBar}>
          <div style={{ position: "relative", flex: 1, minWidth: 220, maxWidth: 340 }}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#94a3b8"
              strokeWidth="2.2" strokeLinecap="round"
              style={{ position: "absolute", left: 10, top: "50%", transform: "translateY(-50%)" }}>
              <circle cx="11" cy="11" r="8"/><path d="m21 21-4.35-4.35"/>
            </svg>
            <input value={busca} onChange={(e) => setBusca(e.target.value)}
              placeholder="Buscar por nome, e-mail ou perfil…"
              style={{ ...searchInput, paddingLeft: 32 }} />
          </div>
          <span style={{ fontSize: 13, color: "#94a3b8", whiteSpace: "nowrap" }}>
            {listaFiltrada.length} de {usuarios.length}
          </span>
          {hasSomeRole(getStoredUser(), ["coordenador", "assistente_treinamento"]) && (
            <a href={busca.trim() ? `/pessoas?q=${encodeURIComponent(busca.trim())}` : "/pessoas"}
              title="Quem participa de treinamentos e não tem conta de acesso não aparece aqui. Procure no cadastro de pessoas."
              style={{ fontSize: 12.5, fontWeight: 700, color: colors.primary, textDecoration: "none", whiteSpace: "nowrap" }}>
              Não achou? Localizar pessoa →
            </a>
          )}

          <div style={viewToggleWrap}>
            <button
              onClick={() => setViewMode("lista")}
              style={{ ...viewToggleBtn, ...(viewMode === "lista" ? viewToggleBtnAtivo : null) }}
              title="Visão em lista"
            >
              ☰ Lista
            </button>
            <button
              onClick={() => setViewMode("cartoes")}
              style={{ ...viewToggleBtn, ...(viewMode === "cartoes" ? viewToggleBtnAtivo : null) }}
              title="Visão em cartões"
            >
              ▦ Cartões
            </button>
          </div>

          {(canEdit || canDelete) && (
            <button style={mineToggle(selectMode)} onClick={toggleSelectMode}>
              {selectMode ? "Cancelar seleção" : "Selecionar usuários"}
            </button>
          )}

          <div style={{ display: "flex", gap: 8, marginLeft: "auto" }}>
            <button style={btnExportarLista} disabled={exportando} onClick={() => exportarUsuarios(false)}>
              {exportando ? "Exportando…" : "Exportar Excel"}
            </button>
            {canCreate && (
              <button style={btnNovoUsuarioFixo} onClick={() => setModal({ modo: "criar" })}>
                + Novo usuário
              </button>
            )}
          </div>
        </div>

        {/* ── Barra de seleção em lote ── */}
        {selectMode && (
          <div style={selectionBar}>
            <span style={selectionCount}>{selecionados.size} de {listaFiltrada.length} selecionado(s)</span>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <button style={ghostButton} onClick={() => setSelecionados(new Set(listaPaginada.map((u) => u.id)))}>
                Selecionar desta página
              </button>
              <button style={ghostButton} onClick={() => setSelecionados(new Set(listaFiltrada.map((u) => u.id)))}>
                Selecionar todos os filtrados
              </button>
              <button style={ghostButton} onClick={() => setSelecionados(new Set())}>Limpar</button>
              <button style={primarySmall} disabled={!selecionados.size || exportando} onClick={() => exportarUsuarios(true)}>
                {exportando ? "Exportando…" : "Exportar selecionados"}
              </button>
              {canEdit && (
                <>
                  <button style={ghostButton} disabled={!selecionados.size || processandoLote} onClick={() => alterarStatusSelecionados(1)}>
                    Ativar selecionados
                  </button>
                  <button style={ghostButton} disabled={!selecionados.size || processandoLote} onClick={() => alterarStatusSelecionados(0)}>
                    Desativar selecionados
                  </button>
                </>
              )}
              {canDelete && (
                <button style={dangerGhost} disabled={!selecionados.size || processandoLote} onClick={excluirSelecionados}>
                  {processandoLote ? "Processando…" : "Excluir selecionados"}
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {/* ── Lista de usuários (tabela ou cartões) ── */}
      {loading ? (
        <div style={loadingBox}>Carregando usuários…</div>
      ) : listaFiltrada.length === 0 ? (
        <div style={emptyState}>
          <div style={emptyIcon}>👥</div>
          <strong>Nenhum usuário encontrado</strong>
          <span>
            {busca || filtroExtra || filtroPerfil !== "todos"
              ? "Ajuste os filtros ou a busca para ver outros usuários."
              : "Nenhum usuário cadastrado ainda."}
          </span>
        </div>
      ) : (
        <div style={viewMode === "cartoes" ? null : tabelaCard}>
          {viewMode === "cartoes" ? (
            <div style={cardsGrid}>
              {listaPaginada.map((u) => (
                <UsuarioCard
                  key={u.id}
                  usuario={u}
                  vinculo={vinculos.get(u.id)}
                  canEdit={canEdit}
                  canDelete={canDelete}
                  selectMode={selectMode}
                  selected={selecionados.has(u.id)}
                  onToggleSelect={() => toggleSelecionado(u.id)}
                  toggling={toggling.has(u.id)}
                  onToggleAtivo={() => toggleAtivo(u)}
                  onEditar={() => setModal({ modo: "editar", usuario: u })}
                  confirmandoExclusao={excluindo === u.id}
                  onIniciarExclusao={() => setExcluindo(u.id)}
                  onExcluir={() => excluir(u.id)}
                  onCancelarExclusao={() => setExcluindo(null)}
                />
              ))}
            </div>
          ) : (
          <div style={tableWrap}>
            <table style={table}>
              <thead>
                <tr>
                  {selectMode && <th style={{ ...th, width: 34 }}></th>}
                  {["Usuário","Perfil","Operações","Vínculo","Status",""].map((h) => (
                    <th key={h} style={th}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {listaPaginada.map((u) => {
                    const clientes = normalizarClientes(u.cliente);
                    const vinculo  = vinculos.get(u.id);
                    const selecionado = selecionados.has(u.id);
                    return (
                      <tr key={u.id} style={{ ...trHover, ...(selecionado ? trSelecionada : null) }}>
                        {selectMode && (
                          <td style={td}>
                            <input
                              type="checkbox"
                              checked={selecionado}
                              onChange={() => toggleSelecionado(u.id)}
                              style={cardCheckbox}
                              aria-label={`Selecionar ${u.nome}`}
                            />
                          </td>
                        )}
                        {/* Usuário */}
                        <td style={td}>
                          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                            <Avatar nome={u.nome} perfil={u.perfil} />
                            <div>
                              <div style={{ fontWeight: 700, color: "#0f172a", fontSize: 14 }}>{u.nome}</div>
                              <div style={{ fontSize: 12, color: "#64748b" }}>{u.email}</div>
                              {u.pessoa_id && (
                                <a
                                  href={`/pessoas/${u.pessoa_id}`}
                                  title="Ver perfil completo"
                                  style={{ display: "inline-block", marginTop: 2, color: colors.accent, fontWeight: 700, fontSize: 11, textDecoration: "none" }}
                                >
                                  Ver perfil completo
                                </a>
                              )}
                            </div>
                          </div>
                        </td>

                        {/* Perfil */}
                        <td style={td}>
                          <span style={{
                            ...badgeBase,
                            background: perfilCor(u.perfil).bg,
                            color: perfilCor(u.perfil).text,
                          }}>
                            {PERFIL_LABEL[String(u.perfil).toLowerCase()] || u.perfil || "—"}
                          </span>
                        </td>

                        {/* Operações */}
                        <td style={td}>
                          {clientes.length ? (
                            <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
                              {clientes.map((c) => (
                                <span key={c} style={chipOp}>{c}</span>
                              ))}
                            </div>
                          ) : (
                            <span style={{ fontSize: 12, color: "#94a3b8" }}>Sem operação</span>
                          )}
                        </td>

                        {/* Vínculo */}
                        <td style={td}>
                          <span style={{ fontSize: 12, color: vinculo ? "#334155" : "#cbd5e1" }}>
                            {vinculo || "—"}
                          </span>
                        </td>

                        {/* Toggle ativo */}
                        <td style={td}>
                          <ToggleAtivo
                            ativo={u.ativo}
                            loading={toggling.has(u.id)}
                            onChange={() => toggleAtivo(u)}
                          />
                        </td>

                        {/* Ações */}
                        <td style={{ ...td, textAlign: "right" }}>
                          <div style={{ display: "flex", gap: 6, justifyContent: "flex-end" }}>
                            {canEdit && (
                              <button style={btnAcao(colors.primaryLight, colors.primary)}
                                onClick={() => setModal({ modo: "editar", usuario: u })}>
                                Editar
                              </button>
                            )}
                            {excluindo === u.id ? (
                              <>
                                <button style={btnAcao(colors.dangerLight, colors.dangerText)}
                                  onClick={() => excluir(u.id)}>
                                  Confirmar
                                </button>
                                <button style={btnAcao("#f1f5f9","#64748b")}
                                  onClick={() => setExcluindo(null)}>
                                  Cancelar
                                </button>
                              </>
                            ) : canDelete ? (
                              <button style={btnAcao(colors.dangerLight, colors.dangerText)}
                                onClick={() => setExcluindo(u.id)}>
                                Excluir
                              </button>
                            ) : null}
                          </div>
                        </td>
                      </tr>
                    );
                })}
              </tbody>
            </table>
          </div>
          )}

          {/* ── Paginação (vale para lista e cartões) ── */}
          {listaFiltrada.length > 0 && (
            <div style={paginacaoBar}>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <span style={{ fontSize: 12, color: "#64748b" }}>
                  Mostrando {(paginaSegura - 1) * tamanhoPagina + 1}
                  –{Math.min(paginaSegura * tamanhoPagina, listaFiltrada.length)} de {listaFiltrada.length}
                </span>
                <select
                  value={tamanhoPagina}
                  onChange={(e) => setTamanhoPagina(Number(e.target.value))}
                  style={selectPagina}
                >
                  {[10, 25, 50].map((n) => (
                    <option key={n} value={n}>{n} por página</option>
                  ))}
                </select>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                <button
                  style={btnPagina(paginaSegura <= 1)}
                  disabled={paginaSegura <= 1}
                  onClick={() => setPaginaAtual((p) => Math.max(1, p - 1))}
                >
                  ‹ Anterior
                </button>
                <span style={{ fontSize: 12, color: "#64748b", fontWeight: 700, padding: "0 4px" }}>
                  Página {paginaSegura} de {totalPaginas}
                </span>
                <button
                  style={btnPagina(paginaSegura >= totalPaginas)}
                  disabled={paginaSegura >= totalPaginas}
                  onClick={() => setPaginaAtual((p) => Math.min(totalPaginas, p + 1))}
                >
                  Próxima ›
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ── Modal criar/editar ── */}
      {modal && (
        <ModalUsuario
          modo={modal.modo}
          usuario={modal.usuario}
          clientes={clientes}
          perfisPermitidos={escopoPerfilDoUsuarioLogado()}
          onSalvar={() => { setModal(null); carregar(); }}
          onFechar={() => setModal(null)}
        />
      )}
    </PortalShell>
  );
}

/* ── Estilos ────────────────────────────── */
const errorBox = { background: colors.dangerLight, color: colors.dangerText, border: "1px solid #fecaca", borderRadius: 12, padding: "10px 14px", fontSize: 13, fontWeight: 600, marginBottom: 14 };
const loadingBox = { background: "#fff", border: "1px solid #e9eef4", borderRadius: 14, padding: 16, color: "#64748b", fontSize: 13 };

const kpiGrid = { display: "grid", gridTemplateColumns: "repeat(4,minmax(0,1fr))", gap: 12, marginBottom: 14 };

/* Barra de distribuição */
const barraWrap    = { background: "#fff", border: "1px solid #e9eef4", borderRadius: 14, padding: "14px 16px", marginBottom: 14 };
const barraTitulo  = { fontSize: 12, fontWeight: 700, color: "#94a3b8", textTransform: "uppercase", letterSpacing: ".05em", marginBottom: 8 };
const barraTrack   = { display: "flex", height: 10, borderRadius: 999, overflow: "hidden", gap: 2, marginBottom: 10 };
const barraLegenda = { display: "flex", gap: 12, flexWrap: "wrap" };
const barraLegendaItem = { display: "flex", alignItems: "center", gap: 5, fontSize: 12, color: "#64748b", fontWeight: 600 };

/* Alertas */
const alertasWrap  = { display: "grid", gap: 8, marginBottom: 14 };
const alertaCard   = { display: "flex", alignItems: "center", gap: 12, borderRadius: 12, padding: "12px 14px" };
const alertaIcon   = { fontSize: 18, flexShrink: 0 };
const alertaTitulo = { fontSize: 13, fontWeight: 800, color: "#0f172a" };
const alertaDesc   = { fontSize: 12, color: "#64748b", marginTop: 2 };
const alertaBtn    = { background: "#fff", border: "1px solid #e2e8f0", borderRadius: 8, padding: "5px 12px", cursor: "pointer", fontSize: 12, fontWeight: 700, color: "#334155", flexShrink: 0 };

/* Pills */
const pillRow = { display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 12 };
const pill    = { padding: "5px 13px", borderRadius: 999, cursor: "pointer", fontSize: 12, whiteSpace: "nowrap" };

/* Barra de controle */
const controlBar = { display: "flex", gap: 10, alignItems: "center", marginBottom: 12, flexWrap: "wrap" };
const searchInput = { height: 38, width: "100%", borderRadius: 10, border: "1px solid #e2e8f0", background: "#f8fafc", fontSize: 13, color: "#334155", outline: "none", paddingRight: 10, boxSizing: "border-box" };
const btnNovoUsuario = { height: 38, padding: "0 18px", borderRadius: 10, border: 0, background: colors.accent, color: "#fff", fontWeight: 800, fontSize: 13, cursor: "pointer", marginLeft: "auto", whiteSpace: "nowrap", boxShadow: `0 4px 12px rgba(217,119,6,.25)` };

/* Tabela */
const tabelaCard = { background: "#fff", border: "1px solid #e9eef4", borderRadius: 14, overflow: "hidden" };
const tableWrap  = { overflowX: "auto" };
const table      = { width: "100%", borderCollapse: "collapse" };
const th         = { textAlign: "left", padding: "10px 14px", borderBottom: "1px solid #f1f5f9", fontSize: 11, fontWeight: 700, color: "#94a3b8", textTransform: "uppercase", letterSpacing: ".04em", whiteSpace: "nowrap", background: "#fafafa" };
const td         = { padding: "12px 14px", borderBottom: "1px solid #f8fafc", verticalAlign: "middle" };
const tdVazio    = { padding: "28px 14px", textAlign: "center", color: "#94a3b8", fontSize: 13 };
const trHover    = { transition: "background .1s" };

/* Paginação */
const paginacaoBar = { display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 10, padding: "12px 14px", borderTop: "1px solid #f1f5f9", background: "#fafafa" };
const selectPagina = { height: 30, borderRadius: 8, border: "1px solid #e2e8f0", background: "#fff", fontSize: 12, color: "#334155", padding: "0 8px", outline: "none", cursor: "pointer" };
const btnPagina = (desabilitado) => ({
  height: 30, padding: "0 12px", borderRadius: 8, border: "1px solid #e2e8f0",
  background: desabilitado ? "#f8fafc" : "#fff", color: desabilitado ? "#cbd5e1" : "#334155",
  fontSize: 12, fontWeight: 700, cursor: desabilitado ? "not-allowed" : "pointer",
});

const badgeBase  = { display: "inline-block", padding: "4px 10px", borderRadius: 999, fontSize: 11, fontWeight: 800 };
const chipOp     = { background: colors.primaryLight, color: colors.primary, border: `1px solid ${colors.primary}55`, borderRadius: 999, padding: "3px 8px", fontSize: 11, fontWeight: 700 };
const btnAcao    = (bg, cor) => ({ background: bg, color: cor, border: 0, borderRadius: 8, padding: "5px 10px", cursor: "pointer", fontSize: 11, fontWeight: 700, whiteSpace: "nowrap" });

/* Modal */
const overlay    = { position: "fixed", inset: 0, background: "rgba(0,0,0,.45)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 999, padding: 16 };
const modal      = { background: "#fff", borderRadius: 20, padding: 24, width: "100%", maxWidth: 620, maxHeight: "90vh", overflowY: "auto", boxShadow: "0 24px 60px rgba(0,0,0,.18)" };
const modalHeader = { display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 16 };
const modalTitulo = { fontSize: 18, fontWeight: 800, color: "#0f172a" };
const modalSub    = { fontSize: 13, color: "#64748b", marginTop: 3 };
const btnFechar   = { background: "#f1f5f9", border: 0, borderRadius: 8, padding: "6px 10px", cursor: "pointer", fontSize: 14, color: "#64748b", fontWeight: 700 };
const modalGrid   = { display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12, marginBottom: 20 };
const modalFooter = { display: "flex", gap: 10, justifyContent: "flex-end" };
const mLabel      = { fontSize: 11, fontWeight: 700, color: "#64748b", textTransform: "uppercase", letterSpacing: ".04em" };
const mInput      = { height: 38, borderRadius: 10, border: "1px solid #e2e8f0", padding: "0 10px", fontSize: 13, color: "#334155", outline: "none", width: "100%", boxSizing: "border-box" };
const errBox      = { background: colors.dangerLight, color: colors.dangerText, border: "1px solid #fecaca", borderRadius: 10, padding: "10px 14px", fontSize: 13, fontWeight: 600, marginBottom: 14 };
const btnSalvar   = { background: colors.accent, color: "#fff", border: 0, borderRadius: 10, padding: "10px 22px", cursor: "pointer", fontWeight: 800, fontSize: 14 };
const btnCancelar = { background: "#f8fafc", color: "#64748b", border: "1px solid #e9eef4", borderRadius: 10, padding: "10px 18px", cursor: "pointer", fontWeight: 600, fontSize: 14 };
const chipRemovivel = { display: "inline-flex", alignItems: "center", gap: 5, background: colors.primaryLight, color: colors.primary, border: `1px solid ${colors.primary}55`, borderRadius: 999, padding: "4px 10px", fontSize: 12, fontWeight: 700 };
const btnChipRemove = { background: "none", border: "none", cursor: "pointer", color: colors.primary, fontWeight: 900, fontSize: 11, padding: 0, lineHeight: 1 };

/* ── Redesign da tela (16/09/2026, restaurado em 14/10/2026): toolbar, seleção em lote, cartões ── */
const btnNovoUsuarioFixo = { ...btnNovoUsuario, marginLeft: 0 };
const toolbarCard = { background: "#fff", border: "1px solid #e9eef4", borderRadius: 16, padding: 14, marginBottom: 14 };

const viewToggleWrap = { display: "flex", border: "1px solid #e2e8f0", borderRadius: 10, padding: 2, background: "#f8fafc" };
const viewToggleBtn = { border: 0, background: "transparent", color: "#64748b", borderRadius: 8, padding: "6px 12px", fontSize: 12, fontWeight: 700, cursor: "pointer", whiteSpace: "nowrap" };
const viewToggleBtnAtivo = { background: "#fff", color: colors.accent, boxShadow: "0 1px 4px rgba(15,23,42,.08)" };

const mineToggle = (active) => ({ border: `1px solid ${active ? "#bfdbfe" : "#e2e8f0"}`, background: active ? "#eff6ff" : "#fff", color: active ? "#1d4ed8" : "#475569", borderRadius: 10, padding: "8px 12px", fontWeight: 800, fontSize: 13, cursor: "pointer", whiteSpace: "nowrap" });

const btnExportarLista = { height: 38, padding: "0 16px", borderRadius: 10, border: "1px solid #e2e8f0", background: "#fff", color: "#334155", fontWeight: 800, fontSize: 13, cursor: "pointer", whiteSpace: "nowrap" };

const selectionBar = { display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap", marginTop: 12, padding: "10px 14px", borderRadius: 12, background: "#eff6ff", border: "1px solid #bfdbfe" };
const selectionCount = { fontSize: 13, fontWeight: 800, color: "#1d4ed8" };
const ghostButton = { border: "1px solid #e2e8f0", background: "#fff", color: "#475569", borderRadius: 9, padding: "8px 11px", fontWeight: 750, fontSize: 12, cursor: "pointer" };
const primarySmall = { border: 0, background: colors.accent, color: "#fff", borderRadius: 9, padding: "8px 12px", fontWeight: 800, fontSize: 12, cursor: "pointer" };
const dangerGhost = { ...ghostButton, color: "#b91c1c", borderColor: "#fecaca" };
const trSelecionada = { background: "#eff6ff" };
const cardCheckbox = { width: 17, height: 17, cursor: "pointer", accentColor: colors.accent, flexShrink: 0 };

const emptyState = { display: "grid", placeItems: "center", gap: 7, minHeight: 220, background: "#fff", border: "1px dashed #cbd5e1", borderRadius: 16, color: "#64748b", textAlign: "center", padding: 24 };
const emptyIcon = { width: 48, height: 48, borderRadius: 14, display: "grid", placeItems: "center", background: "#f1f5f9", fontSize: 21, marginBottom: 4 };

const cardsGrid = { display: "grid", gridTemplateColumns: "repeat(auto-fill,minmax(300px,1fr))", gap: 14, marginBottom: 14 };
const cardUsuario = { background: "#fff", border: "1px solid #e9eef4", borderRadius: 16, padding: 16, boxShadow: "0 4px 14px rgba(15,23,42,.03)", display: "flex", flexDirection: "column", gap: 14 };
const cardUsuarioSelecionado = { border: `1.5px solid ${colors.accent}`, boxShadow: `0 0 0 3px ${colors.primary}22` };
const cardUsuarioTop = { display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 10 };
const cardUsuarioNome = { fontWeight: 800, color: "#0f172a", fontSize: 14, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", maxWidth: 170 };
const cardUsuarioEmail = { fontSize: 12, color: "#64748b", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", maxWidth: 170 };
const cardUsuarioMeio = { display: "flex", flexDirection: "column", gap: 10, paddingTop: 12, borderTop: "1px solid #f1f5f9" };
const cardUsuarioCaption = { fontSize: 10, fontWeight: 800, textTransform: "uppercase", letterSpacing: ".05em", color: "#94a3b8", marginBottom: 4 };
const cardUsuarioRodape = { display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, paddingTop: 12, borderTop: "1px solid #f1f5f9" };
