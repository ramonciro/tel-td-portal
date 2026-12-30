"use client";

import { useEffect, useMemo, useState } from "react";
import { useParams, useSearchParams }   from "next/navigation";
import TurmaPageShell                       from "../../../../components/TurmaPageShell";
import { apiDownload, apiFetch, getStoredUser } from "../../../../services/api";
import { formatDateBR }                     from "../../../../lib/date";
import { colors }                           from "../../../../lib/theme";

function formatDate(v) { return formatDateBR(v); }

function emptyForm(cliente = "", turma = "", supervisor = "") {
  return { nome: "", matricula: "", cpf: "", cliente, turma, supervisor, operacao: "", data_admissao: "" };
}

function formatCpf(cpf) {
  if (!cpf) return "—";
  const digits = String(cpf).replace(/\D/g, "");
  if (digits.length !== 11) return cpf;
  return `${digits.slice(0, 3)}.${digits.slice(3, 6)}.${digits.slice(6, 9)}-${digits.slice(9)}`;
}

/* ─── STATUS de presença → estilo ─── */
function estiloStatus(status) {
  const s = String(status || "pendente").toLowerCase();
  if (s === "presente")  return { background: colors.successLight, color: colors.successText };
  if (s === "ausente")   return { background: colors.dangerLight,  color: colors.dangerText  };
  if (s === "justificado") return { background: colors.warningLight, color: colors.warningText };
  return { background: "#f1f5f9", color: "#64748b" };
}

/* ─── FREQUÊNCIA → estilo ─── */
function estiloFreq(pct) {
  const n = Number(pct || 0);
  if (n >= 90) return { background: colors.successLight, color: colors.successText };
  if (n >= 75) return { background: colors.warningLight, color: colors.warningText };
  return         { background: colors.dangerLight,  color: colors.dangerText  };
}

export default function ParticipantesTurmaPage() {
  const { id } = useParams() || {};
  const searchParams = useSearchParams();

  const [treinamento,   setTreinamento]   = useState(null);
  const [participantes, setParticipantes] = useState([]);
  const [frequencias,   setFrequencias]   = useState([]);
  const [arquivo,       setArquivo]       = useState(null);
  // 12/11/2026 — "Conferir antes": linhas da planilha cuja matrícula já é de outra pessoa (nome divergente).
  // Inclusão manual barrada por matrícula de outra pessoa: guarda a pessoa do cadastro para oferecer os botões.
  const [conflitoManual, setConflitoManual] = useState(null);
  const [candidatasManual, setCandidatasManual] = useState(null); // homônimos que impediram a inclusão (id, matrícula, cliente)
  const [matriculaManual, setMatriculaManual] = useState("");
  const [conflitosLote, setConflitosLote] = useState(null); // null = sem conferência pendente
  const [decisoesLote,  setDecisoesLote]  = useState({});    // { [linha]: "vincular" | "pular" }
  const [form,          setForm]          = useState(emptyForm());
  const [loading,       setLoading]       = useState(true);
  const [importando,    setImportando]    = useState(false);
  const [baixandoModelo, setBaixandoModelo] = useState(false);
  const [salvando,      setSalvando]      = useState(false);
  const [erro,          setErro]          = useState("");
  const [sucesso,       setSucesso]       = useState("");
  const [busca,         setBusca]         = useState("");
  // Desistência do candidato (turma de Avaliação Técnica)
  const [desistindo,    setDesistindo]    = useState(null); // participante que está desistindo
  const [desMotivo,     setDesMotivo]     = useState("");
  const [desData,       setDesData]       = useState("");
  const [desSalvando,   setDesSalvando]   = useState(false);
  const [desErro,       setDesErro]       = useState("");

  /* Seções colapsáveis */
  // Bugfix: o botão "Importar treinandos" da página Gestão de Turmas
  // (presenças) mandava pra cá mas essa seção começa sempre fechada — o
  // usuário clicava numa ação que prometia "importar" e caía numa lista
  // vazia, sem pista de que precisava abrir "↑ Importar Excel" primeiro.
  // Agora, vindo de ?abrir_import=1, a seção já abre sozinha.
  const [abrirImport, setAbrirImport] = useState(() => searchParams.get("abrir_import") === "1");
  const [abrirManual, setAbrirManual] = useState(false);
  // 28/10/2026 — "Incluir pessoa já cadastrada": busca no Cadastro Único e inclui sem redigitar.
  const [abrirCadastrada, setAbrirCadastrada] = useState(false);
  const [buscaPessoa, setBuscaPessoa] = useState("");
  const [achadas, setAchadas] = useState({ itens: [], contas_sem_cadastro: [] });
  const [buscandoPessoa, setBuscandoPessoa] = useState(false);
  const [incluindoId, setIncluindoId] = useState(null);
  // Operação e admissão digitadas para quem ainda não tem esses dados no cadastro: { [pessoaId]: { operacao, data_admissao } }
  const [extras, setExtras] = useState({});
  // Sugestões enquanto digita na inclusão manual (pessoas/contas que já existem no portal).
  const [sugestoes, setSugestoes] = useState({ itens: [], contas_sem_cadastro: [] });

  useEffect(() => { carregarTudo(); }, [id]);

  async function carregarTudo() {
    if (!id) return;
    try {
      setLoading(true);
      setErro(""); setSucesso("");
      const [dadosTreinamento, listaParticipantes, frequenciaData] = await Promise.all([
        apiFetch(`/treinamentos/${id}`),
        apiFetch(`/treinamentos/${id}/participantes`).catch(() => []),
        apiFetch(`/frequencia-individual?treinamento_id=${id}`).catch(() => null),
      ]);
      setTreinamento(dadosTreinamento || null);
      setParticipantes(Array.isArray(listaParticipantes) ? listaParticipantes : []);
      setFrequencias(Array.isArray(frequenciaData?.itens) ? frequenciaData.itens : []);
      setForm(emptyForm(
        dadosTreinamento?.cliente   || "",
        dadosTreinamento?.tema      || "",
        dadosTreinamento?.supervisor || ""
      ));
    } catch (err) {
      setErro(err.message || "Erro ao carregar participantes.");
    } finally {
      setLoading(false);
    }
  }

  // Etapa 1: confere a planilha sem gravar nada. Se não houver conflito de matrícula, já importa.
  // Se houver, mostra o quadro de escolhas (vincular à pessoa do cadastro ou pular) e espera.
  async function importarExcel() {
    if (!arquivo) { setErro("Selecione um arquivo Excel."); return; }
    try {
      setImportando(true); setErro(""); setSucesso("");
      const fd0 = new FormData();
      fd0.append("arquivo", arquivo);
      fd0.append("treinamento_id", String(id));
      fd0.append("simular", "1");
      const previa = await apiFetch("/treinamentos/importar-participantes", { method: "POST", body: fd0 });
      const conflitos = previa?.conflitos || [];
      if (conflitos.length) {
        setConflitosLote(conflitos);
        setDecisoesLote(Object.fromEntries(conflitos.map((c) => [c.linha, "pular"])));
        setImportando(false);
        return;
      }
    } catch (err) {
      setErro(err.message || "Erro ao conferir a planilha.");
      setImportando(false);
      return;
    }
    await gravarImportacao({});
  }

  // Etapa 2: grava. `decisoes` = { [linha]: { acao: "vincular", pessoa_id } } só das linhas em conflito.
  async function gravarImportacao(decisoes) {
    try {
      setImportando(true); setErro(""); setSucesso("");
      const fd = new FormData();
      fd.append("arquivo", arquivo);
      fd.append("treinamento_id", String(id));
      if (decisoes && Object.keys(decisoes).length) fd.append("decisoes", JSON.stringify(decisoes));
      const resultado = await apiFetch("/treinamentos/importar-participantes", { method: "POST", body: fd });

      // Inclusão de usuários (treinandos), 25/09/2026: a importação agora
      // também gera acesso ao portal em lote (Decisão 2 do Ramon) — mostra
      // pro coordenador quantas contas nasceram e quantos participantes
      // ficaram sem login (sem CPF/matrícula na planilha).
      const partesResumo = ["Participantes importados com sucesso."];
      if (resultado?.contas_criadas) {
        partesResumo.push(`${resultado.contas_criadas} conta(s) de acesso criada(s).`);
      }
      if (resultado?.contas_atualizadas) {
        partesResumo.push(`${resultado.contas_atualizadas} conta(s) existente(s) atualizada(s) com este cliente.`);
      }
      if (resultado?.sem_identificador_login) {
        partesResumo.push(`${resultado.sem_identificador_login} participante(s) sem CPF/matrícula ficaram sem login.`);
      }
      const vincAuto = Number(resultado?.vinculadas_automaticamente || 0) - Number(resultado?.vinculadas_por_escolha || 0);
      if (vincAuto > 0) {
        partesResumo.push(`${vincAuto} pessoa(s) já tinham cadastro e foram vinculadas automaticamente, sem duplicar.`);
      }
      if (resultado?.vinculadas_por_escolha) {
        partesResumo.push(`${resultado.vinculadas_por_escolha} linha(s) vinculada(s) à pessoa do cadastro, como você escolheu.`);
      }
      const ign = resultado?.linhas_ignoradas || [];
      const avisoIgn = ign.length
        ? `${ign.length} linha(s) NÃO foram importadas: ` +
          ign.slice(0, 8).map((i) => `linha ${i.linha_excel || i.linha} do Excel (${i.nome}) — ${i.motivo}`).join("; ") +
          (ign.length > 8 ? `; e mais ${ign.length - 8}.` : ".") +
          " Confira e inclua essas pessoas pelo + Adicionar manual ou Incluir pessoa já cadastrada."
        : "";
      setArquivo(null); setAbrirImport(false); setConflitosLote(null); setDecisoesLote({});
      await carregarTudo();
      setSucesso(partesResumo.join(" "));
      if (avisoIgn) setErro(avisoIgn);
    } catch (err) {
      setErro(err.message || "Erro ao importar Excel.");
    } finally {
      setImportando(false);
    }
  }

  // Pedido do Ramon (29/09/2026): "Preciso do Excel base para importação dos
  // treinandos nas turmas" — modelo já vem com Cliente/Turma/Supervisor
  // desta turma preenchidos (ver baixarModeloImportacaoParticipantes no
  // backend), então só falta preencher nome, operação, data de admissão e
  // matrícula/CPF de cada treinando.
  async function baixarModelo() {
    try {
      setBaixandoModelo(true); setErro(""); setSucesso("");
      await apiDownload(
        `/treinamentos/${id}/modelo-importacao-participantes`,
        `modelo-importacao-participantes-turma-${id}.xlsx`
      );
    } catch (err) {
      setErro(err.message || "Erro ao baixar o modelo.");
    } finally {
      setBaixandoModelo(false);
    }
  }

  useEffect(() => {
    if (!abrirCadastrada) return undefined;
    const termo = buscaPessoa.trim();
    if (termo.length < 2) { setAchadas({ itens: [], contas_sem_cadastro: [] }); return undefined; }
    const t = setTimeout(async () => {
      try {
        setBuscandoPessoa(true);
        const r = await apiFetch(`/treinamentos/${id}/pessoas-cadastradas?busca=${encodeURIComponent(termo)}`);
        setAchadas({ itens: r?.itens || [], contas_sem_cadastro: r?.contas_sem_cadastro || [] });
      } catch (err) {
        setErro(err.message || "Erro ao buscar pessoas.");
      } finally {
        setBuscandoPessoa(false);
      }
    }, 300);
    return () => clearTimeout(t);
  }, [buscaPessoa, abrirCadastrada, id]);

  useEffect(() => {
    if (!abrirManual) { setSugestoes({ itens: [], contas_sem_cadastro: [] }); return undefined; }
    const termos = [];
    if (form.nome.trim().length >= 3) termos.push(form.nome.trim());
    const mat = form.matricula.trim();
    if (mat.replace(/\D/g, "").length >= 4 || mat.length >= 4) termos.push(mat);
    const cpf = form.cpf.replace(/\D/g, "");
    if (cpf.length >= 4) termos.push(cpf);
    if (!termos.length) { setSugestoes({ itens: [], contas_sem_cadastro: [] }); return undefined; }
    const t = setTimeout(async () => {
      try {
        const respostas = await Promise.all(
          termos.map((x) => apiFetch(`/treinamentos/${id}/pessoas-cadastradas?busca=${encodeURIComponent(x)}`).catch(() => null))
        );
        const vistos = new Set(); const itens = []; const contasVistas = new Set(); const contas = [];
        respostas.forEach((r) => {
          (r?.itens || []).forEach((i) => { if (!vistos.has(i.id)) { vistos.add(i.id); itens.push(i); } });
          (r?.contas_sem_cadastro || []).forEach((u) => { if (!contasVistas.has(u.usuario_id)) { contasVistas.add(u.usuario_id); contas.push(u); } });
        });
        setSugestoes({ itens, contas_sem_cadastro: contas });
      } catch { /* sugestão é só ajuda: falhou, segue o formulário normal */ }
    }, 400);
    return () => clearTimeout(t);
  }, [form.nome, form.matricula, form.cpf, abrirManual, id]);

  async function incluirContaSemCadastro(u) {
    try {
      setIncluindoId(`u${u.usuario_id}`); setErro(""); setSucesso("");
      const r = await apiFetch(`/treinamentos/${id}/participantes`, {
        method: "POST",
        body: JSON.stringify({
          nome: u.nome, matricula: form.matricula, cpf: form.cpf,
          cliente: treinamento?.cliente || u.cliente || "", turma: treinamento?.tema || "", supervisor: treinamento?.supervisor || "",
        }),
      });
      await carregarTudo();
      setSucesso(r?.message || `${u.nome} incluído(a) na turma.`);
      setForm(emptyForm(treinamento?.cliente || "", treinamento?.tema || "", treinamento?.supervisor || ""));
      setAbrirManual(false);
    } catch (err) {
      setErro(err.message || "Não foi possível incluir esta pessoa.");
    } finally {
      setIncluindoId(null);
    }
  }

  async function incluirPessoaCadastrada(pessoa) {
    try {
      setIncluindoId(pessoa.id); setErro(""); setSucesso("");
      const r = await apiFetch(`/treinamentos/${id}/participantes`, {
        method: "POST",
        body: JSON.stringify({
          pessoa_id: pessoa.id,
          cliente: treinamento?.cliente || pessoa.cliente || "",
          turma: treinamento?.tema || "",
          supervisor: treinamento?.supervisor || "",
          operacao: extras[pessoa.id]?.operacao || "",
          data_admissao: extras[pessoa.id]?.data_admissao || "",
        }),
      });
      await carregarTudo();
      setConflitoManual(null);
      setSucesso(r?.message || `${pessoa.nome} incluído(a) na turma.`);
      if (abrirManual) { setForm(emptyForm(treinamento?.cliente || "", treinamento?.tema || "", treinamento?.supervisor || "")); setAbrirManual(false); }
      const novaConta = r?.vinculo?.conta === "criada" ? "aguardando_primeiro_acesso" : null;
      setAchadas((prev) => ({ ...prev, itens: prev.itens.map((i) => (i.id === pessoa.id ? { ...i, na_turma: true, conta: novaConta || i.conta } : i)) }));
    } catch (err) {
      setErro(err.message || "Não foi possível incluir esta pessoa.");
    } finally {
      setIncluindoId(null);
    }
  }

  async function adicionarParticipanteManual() {
    // Ajuste 15/09/2026 (fim de tarde): matrícula deixou de ser obrigatória
    // — turma de Avaliação Técnica cadastra gente sem matrícula/login no RH
    // de origem, identificada só pelo CPF. Agora exige nome, cliente, turma
    // e pelo menos um dos dois (matrícula OU CPF).
    if (!form.nome || !form.cliente || !form.turma) {
      setErro("Preencha nome, cliente e turma. Matrícula ou CPF ajudam o portal a reconhecer quem já tem cadastro."); return;
    }
    try {
      setSalvando(true); setErro(""); setSucesso(""); setConflitoManual(null); setCandidatasManual(null);
      const resp = await apiFetch(`/treinamentos/${id}/participantes`, {
        method: "POST",
        body: JSON.stringify({
          nome: form.nome, matricula: form.matricula, cpf: form.cpf, cliente: form.cliente,
          turma: form.turma, supervisor: form.supervisor,
          operacao: form.operacao, data_admissao: form.data_admissao || "",
        }),
      });
      setForm(emptyForm(treinamento?.cliente || "", treinamento?.tema || "", treinamento?.supervisor || ""));
      setAbrirManual(false);
      await carregarTudo();
      setSucesso(resp?.message || "Participante adicionado com sucesso.");
    } catch (err) {
      setErro(err.message || "Não foi possível adicionar manualmente.");
      if (err?.dados?.conflito_matricula && err.dados.pessoa_existente?.id) {
        setConflitoManual({ ...err.dados.pessoa_existente, pode_incluir: err.dados.pode_incluir_existente !== false });
      }
      if (err?.dados?.ambiguo && Array.isArray(err.dados.candidatas) && err.dados.candidatas.length) {
        setCandidatasManual(err.dados.candidatas);
      }
      setMatriculaManual(String(form.matricula || "").trim());
    } finally {
      setSalvando(false);
    }
  }

  async function exportarPrimeiraAula() {
    try {
      setErro(""); setSucesso("");
      await apiDownload(`/treinamentos/${id}/exportar-primeira-aula`, `turma-${id}-primeira-aula.xlsx`);
      setSucesso("Arquivo exportado com sucesso.");
    } catch (err) { setErro(err.message || "Erro ao exportar."); }
  }

  function hojeISO() {
    return new Date().toLocaleDateString("en-CA", { timeZone: "America/Bahia" });
  }

  function abrirDesistencia(item) {
    setDesistindo(item); setDesMotivo(""); setDesData(hojeISO()); setDesErro("");
  }

  async function confirmarDesistencia() {
    if (!desistindo) return;
    const motivo = desMotivo.trim();
    if (motivo.length < 3) { setDesErro("Informe o motivo da desistência."); return; }
    try {
      setDesSalvando(true); setDesErro(""); setErro(""); setSucesso("");
      await apiFetch(`/treinamentos/participantes/${desistindo.id}/desistencia`, {
        method: "POST",
        body: JSON.stringify({ motivo, data: desData || undefined }),
      });
      const nome = desistindo.nome;
      setDesistindo(null);
      setSucesso(`Desistência de ${nome} registrada. Ele(a) sai da conta da turma e continua na lista como desistente.`);
      await carregarTudo();
    } catch (err) {
      setDesErro(err.message || "Erro ao registrar a desistência.");
    } finally {
      setDesSalvando(false);
    }
  }

  async function desfazerDesistencia(item) {
    if (!window.confirm(`Desfazer a desistência de ${item.nome}? Ele(a) volta para a conta da turma.`)) return;
    try {
      setErro(""); setSucesso("");
      await apiFetch(`/treinamentos/participantes/${item.id}/desistencia`, { method: "DELETE" });
      setSucesso(`${item.nome} voltou para a conta da turma.`);
      await carregarTudo();
    } catch (err) { setErro(err.message || "Erro ao desfazer a desistência."); }
  }

  async function removerParticipante(item) {
    if (!window.confirm(`Remover ${item.nome} da turma?`)) return;
    try {
      setErro(""); setSucesso("");
      if (!item?.id) throw new Error("Participante sem identificador.");
      await apiFetch(`/treinamentos/participantes/${item.id}`, { method: "DELETE" });
      setParticipantes((prev) => prev.filter((p) => p.id !== item.id));
      setSucesso("Participante removido.");
      await carregarTudo();
    } catch (err) { setErro(err.message || "Erro ao remover."); }
  }

  /* Resumo rápido */
  const resumo = useMemo(() => {
    const total    = participantes.length;
    const removidos = participantes.filter(
      (p) => String(p.status_presenca || "").toLowerCase() === "removido"
    ).length;
    const desistentes = participantes.filter((p) => p.desistente).length;
    const ativos   = total - removidos - desistentes;
    return { total, ativos, inativos: removidos, desistentes };
  }, [participantes]);

  const ehAvaliacaoTecnica =
    participantes.some((p) => p.avaliacao_tecnica === true) ||
    String(treinamento?.subtipo || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase() === "avaliacao tecnica";

  /* Lista filtrada */
  const listaFiltrada = useMemo(() => {
    const t = busca.trim().toLowerCase();
    if (!t) return participantes;
    return participantes.filter((p) =>
      [p.nome, p.matricula, p.cpf, p.operacao, p.supervisor]
        .join(" ").toLowerCase().includes(t)
    );
  }, [participantes, busca]);

  function renderPessoa(p) {
    const conta = {
      ativa: { t: "Conta ativa", bg: colors.successLight, c: colors.successText },
      aguardando_primeiro_acesso: { t: "Aguardando 1º acesso", bg: colors.warningLight, c: colors.warningText },
      inativa: { t: "Conta inativa", bg: colors.dangerLight, c: colors.dangerText },
      sem_conta: { t: "Sem conta de acesso", bg: "#f1f5f9", c: "#64748b" },
    }[p.conta] || { t: "", bg: "#f1f5f9", c: "#64748b" };
    return (
      <div key={p.id} style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", border: "1px solid #e9eef4", borderRadius: 10, padding: "8px 12px" }}>
        <div style={{ flex: 1, minWidth: 200 }}>
          <div style={{ fontWeight: 700, fontSize: 13, color: "#334155" }}>{p.nome}</div>
          <div style={{ fontSize: 12, color: "#94a3b8" }}>
            {p.matricula ? `Matrícula ${p.matricula}` : "Sem matrícula"}
            {p.cpf_final ? ` · CPF final ${p.cpf_final}` : ""}
            {p.cliente ? ` · ${p.cliente}` : ""}
            {p.operacao ? ` · Operação ${p.operacao}` : ""}
            {p.data_admissao ? ` · Admissão ${formatDate(p.data_admissao)}` : ""}
          </div>
        </div>
        <span style={{ ...conta, background: conta.bg, color: conta.c, borderRadius: 999, padding: "3px 10px", fontSize: 11, fontWeight: 700 }}>{conta.t}</span>
        {!p.na_turma && (!p.operacao || !p.data_admissao) && (
          <div style={{ display: "flex", gap: 6, flexBasis: "100%", flexWrap: "wrap", order: 5 }}>
            {!p.operacao && (
              <input
                value={extras[p.id]?.operacao || ""}
                onChange={(e) => setExtras((prev) => ({ ...prev, [p.id]: { ...prev[p.id], operacao: e.target.value } }))}
                placeholder="Operação (sem registro — preencha para guardar no cadastro)"
                style={{ ...fieldInput, height: 32, flex: 1, minWidth: 220 }}
              />
            )}
            {!p.data_admissao && (
              <input
                type="date"
                value={extras[p.id]?.data_admissao || ""}
                onChange={(e) => setExtras((prev) => ({ ...prev, [p.id]: { ...prev[p.id], data_admissao: e.target.value } }))}
                title="Data de admissão (sem registro — preencha para guardar no cadastro)"
                style={{ ...fieldInput, height: 32 }}
              />
            )}
          </div>
        )}
        {p.na_turma ? (
          <span style={{ fontSize: 12, fontWeight: 700, color: colors.successText }}>✓ Já está nesta turma</span>
        ) : (
          <button style={btnCoral} disabled={incluindoId === p.id} onClick={() => incluirPessoaCadastrada(p)}>
            {incluindoId === p.id ? "Incluindo…" : "Incluir na turma"}
          </button>
        )}
      </div>
    );
  }

  function campo(key) {
    return (e) => setForm((prev) => ({ ...prev, [key]: e.target.value }));
  }

  const perfilAtual = String(getStoredUser()?.perfil || "").toLowerCase();
  const podeLocalizar = ["coordenador", "assistente_treinamento", "super_admin"].includes(perfilAtual);

  return (
    <TurmaPageShell id={id} treinamento={treinamento} loading={loading} abaAtiva="participantes">

      {/* Feedback */}
      {erro    && <div style={errorBox}>{erro}</div>}
      {conflitoManual && (
        <div style={{ ...errorBox, background: colors.warningLight, color: colors.warningText, border: `1px solid ${colors.warning}`, display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
          <span style={{ flex: "1 1 260px" }}>
            Pessoa que já tem esta matrícula: <strong>{conflitoManual.nome}</strong>
            {conflitoManual.cliente ? ` (${conflitoManual.cliente})` : ""}. Se é a mesma pessoa, inclua pelo cadastro. Se não é, confira a matrícula.
          </span>
          <a href={`/pessoas/${conflitoManual.id}`} target="_blank" rel="noreferrer" style={{ ...btnOutline, textDecoration: "none", display: "inline-block" }}>
            Abrir cadastro
          </a>
          {podeLocalizar && matriculaManual && (
            <a href={`/pessoas?q=${encodeURIComponent(matriculaManual)}`} target="_blank" rel="noreferrer" style={{ ...btnOutline, textDecoration: "none", display: "inline-block" }}>
              Ver todos com esta matrícula
            </a>
          )}
          {conflitoManual.pode_incluir ? (
            <button style={btnCoral} disabled={incluindoId === conflitoManual.id}
              onClick={() => incluirPessoaCadastrada({ id: conflitoManual.id, nome: conflitoManual.nome, cliente: conflitoManual.cliente })}>
              {incluindoId === conflitoManual.id ? "Incluindo…" : "Incluir esta pessoa"}
            </button>
          ) : (
            <span style={{ fontSize: 12 }}>Pessoa de outro cliente: peça à coordenação.</span>
          )}
        </div>
      )}
      {candidatasManual && (
        <div style={{ ...errorBox, background: colors.warningLight, color: colors.warningText, border: `1px solid ${colors.warning}` }}>
          <div style={{ marginBottom: 8 }}>Pessoas cadastradas com este nome (confira qual é a certa):</div>
          <div style={{ display: "grid", gap: 6 }}>
            {candidatasManual.map((c) => (
              <div key={c.id} style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
                <span style={{ flex: "1 1 240px" }}>
                  <strong>{c.nome}</strong> — {c.matricula ? `matrícula ${c.matricula}` : "sem matrícula"}{c.cliente ? ` · ${c.cliente}` : " · sem cliente"}
                </span>
                <a href={`/pessoas/${c.id}`} target="_blank" rel="noreferrer" style={{ ...btnOutline, textDecoration: "none", display: "inline-block" }}>Abrir cadastro nº {c.id}</a>
                {c.pode_incluir !== false ? (
                  <button style={btnCoral} disabled={incluindoId === c.id} onClick={() => incluirPessoaCadastrada({ id: c.id, nome: c.nome, cliente: c.cliente })}>
                    {incluindoId === c.id ? "Incluindo…" : "Incluir esta pessoa"}
                  </button>
                ) : (
                  <span style={{ fontSize: 12 }}>Pessoa de outro cliente: peça à coordenação.</span>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
      {sucesso && <div style={successBox}>{sucesso}</div>}

      {!loading && !ehAvaliacaoTecnica && participantes.length > 0 && (
        <div style={{ fontSize: 12, color: "#64748b", background: "#f8fafc", border: "1px solid #e9eef4", borderRadius: 10, padding: "8px 12px", marginBottom: 12 }}>
          O botão <strong>Desistência</strong> só aparece em turma do subtipo Avaliação Técnica.{" "}
          {treinamento?.subtipo ? <>Esta turma está como “{treinamento.subtipo}”.</> : <>Esta turma está sem subtipo.</>}{" "}
          Se ela é uma avaliação técnica, ajuste o subtipo em <a href="/treinamentos" style={{ color: colors.accent, fontWeight: 700 }}>Treinamentos</a>.
        </div>
      )}

      {/* ── KPIs rápidos ── */}
      <div style={kpiRow}>
        {[
          { label: "Total",   value: resumo.total,   cor: "#334155"         },
          { label: "Ativos",  value: resumo.ativos,  cor: colors.success    },
          { label: "Inativos",value: resumo.inativos,cor: resumo.inativos > 0 ? colors.danger : "#94a3b8" },
          ...(ehAvaliacaoTecnica || resumo.desistentes > 0
            ? [{ label: "Desistentes", value: resumo.desistentes, cor: resumo.desistentes > 0 ? "#b45309" : "#94a3b8" }]
            : []),
          { label: "Com freq.",
            value: frequencias.length,
            cor: frequencias.length > 0 ? colors.primary : "#94a3b8" },
        ].map(({ label, value, cor }) => (
          <div key={label} style={kpiChip}>
            <span style={{ fontSize: 26, fontWeight: 900, color: cor, lineHeight: 1 }}>{value}</span>
            <span style={{ fontSize: 12, color: "#94a3b8", fontWeight: 600 }}>{label}</span>
          </div>
        ))}

        {/* Ações no canto direito dos KPIs */}
        <div style={{ marginLeft: "auto", display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          <button style={btnOutline} onClick={() => { setAbrirImport((v) => !v); setAbrirManual(false); setAbrirCadastrada(false); }}>
            {abrirImport ? "Fechar import" : "↑ Importar Excel"}
          </button>
          <button style={btnOutline} onClick={() => { setAbrirCadastrada((v) => !v); setAbrirImport(false); setAbrirManual(false); }}>
            {abrirCadastrada ? "Fechar busca" : "🔎 Incluir pessoa já cadastrada"}
          </button>
          <button style={btnOutline} onClick={() => { setAbrirManual((v) => !v); setAbrirImport(false); setAbrirCadastrada(false); }}>
            {abrirManual ? "Fechar form." : "+ Adicionar manual"}
          </button>
          <button style={btnOutline} onClick={exportarPrimeiraAula}>
            Exportar 1ª aula
          </button>
        </div>
      </div>

      {/* ── Seção: Importar Excel (colapsável) ── */}
      {abrirImport && (
        <div style={secaoCard}>
          <div style={secaoHeader}>
            <div>
              <div style={secaoTitulo}>Importar base via Excel</div>
              <div style={secaoSub}>Importe uma única vez e reutilize nas aulas do cronograma.</div>
            </div>
            <button style={btnOutline} onClick={baixarModelo} disabled={baixandoModelo}>
              {baixandoModelo ? "Gerando…" : "⬇ Baixar modelo"}
            </button>
          </div>
          <div style={importRow}>
            <input
              type="file" accept=".xlsx,.xls"
              onChange={(e) => { setArquivo(e.target.files?.[0] || null); setConflitosLote(null); setDecisoesLote({}); }}
              style={{ fontSize: 13 }}
            />
            <button style={btnCoral} onClick={importarExcel} disabled={importando}>
              {importando ? "Conferindo…" : "Importar"}
            </button>
          </div>
          {conflitosLote && (
            <div style={{ marginTop: 14, border: `1px solid ${colors.warning}`, background: colors.warningLight, borderRadius: 12, padding: 14 }}>
              <div style={{ fontWeight: 700, color: colors.warningText, fontSize: 14 }}>
                {conflitosLote.length} linha(s) com matrícula que já é de outra pessoa
              </div>
              <p style={{ ...helperText, marginTop: 4 }}>
                Nada foi gravado ainda. Em cada linha, escolha <strong>Vincular</strong> (usa a pessoa que já está no cadastro,
                com o nome do cadastro) ou <strong>Pular</strong> (a linha fica de fora). Só vincule se for a mesma pessoa:
                se a matrícula foi reaproveitada por outra pessoa, pule e corrija o cadastro antes.
              </p>
              <div style={{ overflowX: "auto", marginTop: 8 }}>
                <table style={{ width: "100%", borderCollapse: "collapse", background: "#fff", borderRadius: 8 }}>
                  <thead>
                    <tr>
                      <th style={th}>Linha</th>
                      <th style={th}>Na planilha</th>
                      <th style={th}>No cadastro</th>
                      <th style={th}>O que fazer</th>
                    </tr>
                  </thead>
                  <tbody>
                    {conflitosLote.map((c) => {
                      const dec = decisoesLote[c.linha] || "pular";
                      const podeVincular = c.pode_vincular && c.tipo === "cadastro";
                      return (
                        <tr key={c.linha}>
                          <td style={td}>{c.linha_excel}</td>
                          <td style={td}>
                            <strong>{c.nome}</strong><br />
                            <span style={{ color: "#94a3b8", fontSize: 12 }}>matrícula {c.matricula || "—"}{c.cliente ? ` · ${c.cliente}` : ""}</span>
                          </td>
                          <td style={td}>
                            {c.tipo === "planilha" ? (
                              <>
                                <strong>{c.pessoa.nome}</strong><br />
                                <span style={{ color: "#94a3b8", fontSize: 12 }}>mesma matrícula na linha {c.linha_anterior_excel} da planilha</span>
                              </>
                            ) : c.tipo === "cpf" ? (
                              <>
                                <strong>{c.pessoa.nome}</strong><br />
                                <span style={{ color: "#94a3b8", fontSize: 12 }}>
                                  o CPF da linha é desta pessoa, com matrícula {c.pessoa.matricula}{c.pessoa.cpf_final ? ` (CPF final ${c.pessoa.cpf_final})` : ""}
                                  {c.pessoa.id ? (<> · <a href={`/pessoas/${c.pessoa.id}`} target="_blank" rel="noreferrer" style={{ color: colors.primary || "#1d4ed8" }}>abrir cadastro nº {c.pessoa.id}</a></>) : null}
                                </span>
                              </>
                            ) : (
                              <>
                                <strong>{c.pessoa.nome}</strong><br />
                                <span style={{ color: "#94a3b8", fontSize: 12 }}>
                                  matrícula {c.pessoa.matricula}{c.pessoa.cliente ? ` · ${c.pessoa.cliente}` : " · sem cliente"}
                                  {c.pessoa.id ? (<> · <a href={`/pessoas/${c.pessoa.id}`} target="_blank" rel="noreferrer" style={{ color: colors.primary || "#1d4ed8" }}>abrir cadastro nº {c.pessoa.id}</a></>) : null}
                                  {podeLocalizar && c.pessoa.matricula ? (<> · <a href={`/pessoas?q=${encodeURIComponent(c.pessoa.matricula)}`} target="_blank" rel="noreferrer" style={{ color: colors.primary || "#1d4ed8" }}>ver todos com esta matrícula</a></>) : null}
                                </span>
                              </>
                            )}
                          </td>
                          <td style={td}>
                            {podeVincular ? (
                              <div style={{ display: "flex", gap: 12 }}>
                                <label style={{ cursor: "pointer", fontSize: 13 }}>
                                  <input type="radio" name={`dec-${c.linha}`} checked={dec === "vincular"}
                                    onChange={() => setDecisoesLote((d) => ({ ...d, [c.linha]: "vincular" }))} /> Vincular
                                </label>
                                <label style={{ cursor: "pointer", fontSize: 13 }}>
                                  <input type="radio" name={`dec-${c.linha}`} checked={dec === "pular"}
                                    onChange={() => setDecisoesLote((d) => ({ ...d, [c.linha]: "pular" }))} /> Pular
                                </label>
                              </div>
                            ) : (
                              <span style={{ fontSize: 12, color: "#64748b" }}>
                                {c.tipo === "planilha"
                                  ? "Será pulada. Corrija a matrícula na planilha."
                                  : c.tipo === "cpf"
                                    ? "Será pulada. CPF e matrícula apontam para pessoas diferentes: confira os dois na planilha."
                                    : "Será pulada. A pessoa é de outro cliente: peça à coordenação."}
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <div style={{ display: "flex", gap: 10, marginTop: 12, flexWrap: "wrap" }}>
                <button style={btnCoral} disabled={importando} onClick={() => {
                  const dec = {};
                  for (const c of conflitosLote) {
                    if (c.pode_vincular && c.tipo === "cadastro" && decisoesLote[c.linha] === "vincular") {
                      dec[c.linha] = { acao: "vincular", pessoa_id: c.pessoa.id };
                    }
                  }
                  gravarImportacao(dec);
                }}>
                  {importando ? "Importando…" : "Importar com estas escolhas"}
                </button>
                <button style={btnOutline} disabled={importando} onClick={() => {
                  const todas = {};
                  for (const c of conflitosLote) if (c.pode_vincular && c.tipo === "cadastro") todas[c.linha] = "vincular";
                  setDecisoesLote((d) => ({ ...d, ...todas }));
                }}>Vincular todas as possíveis</button>
                <button style={btnOutline} disabled={importando} onClick={() => { setConflitosLote(null); setDecisoesLote({}); }}>
                  Cancelar
                </button>
              </div>
            </div>
          )}
          <p style={helperText}>
            Colunas obrigatórias: <strong>nome</strong>, <strong>cliente</strong>,{" "}
            <strong>turma</strong>, <strong>supervisor</strong>,{" "}
            <strong>operacao</strong>, <strong>data_admissao</strong>, e pelo menos uma
            das duas: <strong>matricula</strong> ou <strong>cpf</strong> (em turma de
            Avaliação Técnica, sem matrícula/login no RH de origem, use a coluna cpf).
            Não sabe o formato? Use o botão <strong>Baixar modelo</strong> acima —
            ele já vem com cliente, turma e supervisor preenchidos.
          </p>
          <p style={{ ...helperText, color: colors.dangerText, fontWeight: 600, marginTop: 6 }}>
            Atenção: importar uma planilha substitui toda a lista de participantes
            desta turma e apaga a chamada/presença já lançada para ela. Se a turma
            já tem chamada feita, confira com cuidado antes de reimportar.
          </p>
        </div>
      )}

      {/* ── Seção: Incluir pessoa já cadastrada (colapsável) ── */}
      {abrirCadastrada && (
        <div style={secaoCard}>
          <div style={secaoTitulo}>Incluir pessoa já cadastrada</div>
          <div style={secaoSub}>
            Procure por nome, matrícula ou CPF. Quem já existe no portal entra na turma com o mesmo
            cadastro e a mesma conta de acesso — sem digitar de novo e sem duplicar.
          </div>
          <input
            autoFocus
            value={buscaPessoa}
            onChange={(e) => setBuscaPessoa(e.target.value)}
            placeholder="Digite pelo menos 2 letras do nome, ou a matrícula / CPF"
            style={{ ...fieldInput, width: "100%", marginTop: 10 }}
          />
          {buscandoPessoa && <p style={{ ...helperText, marginTop: 8 }}>Buscando…</p>}
          {!buscandoPessoa && buscaPessoa.trim().length >= 2 && achadas.itens.length === 0 && (
            <p style={{ ...helperText, marginTop: 8 }}>
              Ninguém encontrado com esse termo. Se a pessoa é nova, use <strong>+ Adicionar manual</strong>.
            </p>
          )}
          {achadas.itens.length > 0 && (
            <div style={{ marginTop: 10, display: "grid", gap: 6 }}>
              {achadas.itens.map((p) => renderPessoa(p))}
            </div>
          )}
          {achadas.contas_sem_cadastro.length > 0 && (
            <p style={{ ...helperText, marginTop: 10 }}>
              Também há conta(s) criada(s) na Gestão de Usuários com esse nome (
              {achadas.contas_sem_cadastro.map((u) => u.nome).join(", ")}) que ainda não estão ligadas a uma pessoa.
              Ao incluir a pessoa pelo <strong>nome completo</strong> em <strong>+ Adicionar manual</strong>,
              o portal liga a conta ao cadastro automaticamente.
            </p>
          )}
        </div>
      )}

      {/* ── Seção: Formulário manual (colapsável) ── */}
      {abrirManual && (
        <div style={secaoCard}>
          <div style={secaoTitulo}>Adicionar participante manualmente</div>
          <div style={secaoSub}>Inclusão individual usando a mesma estrutura da base da turma.</div>
          <div style={formGrid}>
            {[
              { key: "nome",          label: "Nome",          placeholder: "Nome completo" },
              { key: "matricula",     label: "Matrícula",     placeholder: "Matrícula (ou deixe em branco se só tiver CPF)" },
              { key: "cpf",           label: "CPF",           placeholder: "Somente números" },
              { key: "cliente",       label: "Cliente",       placeholder: "Cliente" },
              { key: "turma",         label: "Turma",         placeholder: "Turma" },
              { key: "supervisor",    label: "Supervisor",    placeholder: "Supervisor" },
              { key: "operacao",      label: "Operação",      placeholder: "Operação" },
            ].map(({ key, label, placeholder }) => (
              <div key={key} style={fieldWrap}>
                <label style={fieldLabel}>{label}</label>
                <input
                  value={form[key]}
                  onChange={campo(key)}
                  placeholder={placeholder}
                  style={fieldInput}
                />
              </div>
            ))}
            <div style={fieldWrap}>
              <label style={fieldLabel}>Data admissão</label>
              <input
                type="date"
                value={form.data_admissao}
                onChange={campo("data_admissao")}
                style={fieldInput}
              />
            </div>
          </div>
          {(sugestoes.itens.length > 0 || sugestoes.contas_sem_cadastro.length > 0) && (
            <div style={{ marginTop: 12, border: "1px solid #fde68a", background: "#fffbeb", borderRadius: 12, padding: 12 }}>
              <div style={{ fontWeight: 800, fontSize: 13, color: "#92400e" }}>Esta pessoa já pode estar no portal</div>
              <div style={{ fontSize: 12, color: "#92400e", marginBottom: 8 }}>
                Encontramos cadastro com nome, matrícula ou CPF parecidos. Se for a mesma pessoa, inclua por aqui — mantém o mesmo cadastro e a mesma conta.
              </div>
              <div style={{ display: "grid", gap: 6 }}>
                {sugestoes.itens.map((p) => renderPessoa(p))}
                {sugestoes.contas_sem_cadastro.map((u) => (
                  <div key={`u${u.usuario_id}`} style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", border: "1px solid #e9eef4", background: "#fff", borderRadius: 10, padding: "8px 12px" }}>
                    <div style={{ flex: 1, minWidth: 200 }}>
                      <div style={{ fontWeight: 700, fontSize: 13, color: "#334155" }}>{u.nome}</div>
                      <div style={{ fontSize: 12, color: "#94a3b8" }}>Usuário do portal{u.cliente ? ` · ${u.cliente}` : ""}{u.ativo ? "" : " · conta inativa"} — ainda sem cadastro de pessoa</div>
                    </div>
                    <button style={btnCoral} disabled={incluindoId === `u${u.usuario_id}`} onClick={() => incluirContaSemCadastro(u)}>
                      {incluindoId === `u${u.usuario_id}` ? "Incluindo…" : "Incluir na turma"}
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
          <p style={helperText}>
            Matrícula e CPF são opcionais, mas é por eles (e pelo nome) que o portal reconhece quem já
            tem cadastro e vincula à turma sem duplicar. Sem nenhum dos dois a pessoa entra na turma,
            mas ainda não consegue acessar o portal. Quem já foi cadastrado antes? Use{" "}
            <strong>Incluir pessoa já cadastrada</strong>.
          </p>
          <div style={{ marginTop: 14, display: "flex", gap: 8 }}>
            <button style={btnCoral} onClick={adicionarParticipanteManual} disabled={salvando}>
              {salvando ? "Salvando…" : "Adicionar participante"}
            </button>
            <button style={btnGhost} onClick={() => setAbrirManual(false)}>Cancelar</button>
          </div>
        </div>
      )}

      {/* ── Tabela de participantes ── */}
      <div style={tabelaCard}>
        <div style={tabelaHeader}>
          <div>
            <span style={secaoTitulo}>Base da turma</span>
            <span style={contagem}>
              {" "}{listaFiltrada.length} de {participantes.length} participante{participantes.length !== 1 ? "s" : ""}
            </span>
          </div>
          <div style={{ position: "relative" }}>
            <svg
              width="14" height="14" viewBox="0 0 24 24" fill="none"
              stroke="#94a3b8" strokeWidth="2.2" strokeLinecap="round"
              style={{ position: "absolute", left: 10, top: "50%", transform: "translateY(-50%)" }}
            >
              <circle cx="11" cy="11" r="8"/><path d="m21 21-4.35-4.35"/>
            </svg>
            <input
              placeholder="Buscar participante…"
              value={busca}
              onChange={(e) => setBusca(e.target.value)}
              style={searchInput}
            />
          </div>
        </div>

        <div style={tableWrap}>
          <table style={table}>
            <thead>
              <tr>
                {["Nome","Matrícula","CPF","Cliente","Supervisor","Operação","Admissão","Status","Freq.",""].map((h) => (
                  <th key={h} style={th}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {listaFiltrada.length === 0 ? (
                <tr>
                  <td colSpan={10} style={tdVazio}>
                    {busca ? "Nenhum participante encontrado para a busca." : "Nenhum participante importado ainda."}
                  </td>
                </tr>
              ) : (
                listaFiltrada.map((item, idx) => {
                  const freq = frequencias.find(
                    (f) => String(f.treinando_nome || "").trim().toLowerCase() ===
                           String(item.nome || "").trim().toLowerCase()
                  );
                  const statusStr = item.status_presenca || "pendente";
                  return (
                    <tr key={item.id} style={{ background: idx % 2 === 0 ? "#fff" : "#fafafa", opacity: item.desistente ? 0.62 : 1 }}>
                      <td style={{ ...td, fontWeight: 600 }}>
                        <span style={item.desistente ? { textDecoration: "line-through", textDecorationColor: "#cbd5e1" } : undefined}>{item.nome}</span>
                        {item.desistente && (
                          <div style={{ marginTop: 3, fontWeight: 500, fontSize: 11, color: "#92400e" }}>
                            <span style={{ ...pill, background: String(item.desistencia_motivo || "").startsWith("Eliminado por faltas") ? colors.dangerLight : colors.warningLight, color: String(item.desistencia_motivo || "").startsWith("Eliminado por faltas") ? colors.dangerText : colors.warningText, marginRight: 6 }}>{String(item.desistencia_motivo || "").startsWith("Eliminado por faltas") ? "Eliminado" : "Desistente"}</span>
                            {item.desistencia_data ? `em ${formatDate(item.desistencia_data)}` : ""}
                            {item.desistencia_motivo ? ` · ${item.desistencia_motivo}` : ""}
                            {item.desistencia_por ? ` · registrado por ${item.desistencia_por}` : ""}
                          </div>
                        )}
                      </td>
                      <td style={{ ...td, color: "#64748b" }}>{item.matricula || "—"}</td>
                      <td style={{ ...td, color: "#64748b" }}>{formatCpf(item.cpf)}</td>
                      <td style={td}>{item.cliente}</td>
                      <td style={td}>{item.supervisor || "—"}</td>
                      <td style={td}>{item.operacao   || "—"}</td>
                      <td style={{ ...td, color: "#64748b" }}>{formatDate(item.data_admissao)}</td>
                      <td style={td}>
                        {item.desistente ? (
                          <span style={{ fontSize: 11, color: "#94a3b8" }}>fora da conta</span>
                        ) : (
                          <span style={{ ...pill, ...estiloStatus(statusStr) }}>
                            {statusStr}
                          </span>
                        )}
                      </td>
                      <td style={td}>
                        {item.desistente ? (
                          <span style={{ fontSize: 11, color: "#94a3b8" }}>—</span>
                        ) : freq ? (
                          <>
                            <span style={{ ...pill, ...estiloFreq(freq.frequencia_percentual) }}>
                              {freq.frequencia_percentual}%
                            </span>
                            {item.avaliacao_tecnica && (
                              <div
                                style={{ marginTop: 3, fontSize: 11, fontWeight: 600, color: Number(freq.ausentes || 0) >= 3 ? "#b91c1c" : Number(freq.ausentes || 0) === 2 ? "#b45309" : "#64748b" }}
                                title="Faltas contadas para a eliminação (a falta justificada conta como falta). Com 3 faltas a pessoa é eliminada."
                              >
                                {Number(freq.ausentes || 0)} {Number(freq.ausentes || 0) === 1 ? "falta" : "faltas"} · {Number(freq.presentes || 0)} pres.
                              </div>
                            )}
                          </>
                        ) : (
                          <span style={{ fontSize: 11, color: "#94a3b8" }}>s/d</span>
                        )}
                      </td>
                      <td style={td}>
                        <div style={{ display: "flex", gap: 8, alignItems: "center", justifyContent: "flex-end" }}>
                          {item.pessoa_id && (
                            <a href={`/pessoas/${item.pessoa_id}`} style={linkPerfil} title="Ver perfil completo">
                              Perfil
                            </a>
                          )}
                          {ehAvaliacaoTecnica && !item.desistente && (
                            <button style={btnDesistencia} onClick={() => abrirDesistencia(item)} title="Registrar a desistência do candidato: ele sai da conta da turma">
                              Desistência
                            </button>
                          )}
                          {item.desistente && (
                            <button style={btnDesfazer} onClick={() => desfazerDesistencia(item)} title="Desfazer a desistência: volta para a conta da turma">
                              Desfazer
                            </button>
                          )}
                          <button style={btnRemover} onClick={() => removerParticipante(item)}>
                            Remover
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {desistindo && (
        <div style={overlay} onClick={() => !desSalvando && setDesistindo(null)}>
          <div style={modal} onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="Registrar desistência">
            <div style={{ fontSize: 16, fontWeight: 800, color: "#0f172a" }}>Registrar desistência</div>
            <p style={{ margin: "6px 0 14px", fontSize: 13, color: "#64748b", lineHeight: 1.45 }}>
              <strong>{desistindo.nome}</strong> deixa de contar na turma (total, chamada, % de presença e relatórios) e continua na lista como <em>Desistente</em>. Dá para desfazer depois.
            </p>
            <label style={fieldWrap}>
              <span style={fieldLabel}>Motivo *</span>
              <input style={fieldInput} value={desMotivo} maxLength={255} autoFocus onChange={(e) => setDesMotivo(e.target.value)} placeholder="Ex.: aceitou outra vaga, não compareceu mais…" />
            </label>
            <label style={{ ...fieldWrap, marginTop: 10 }}>
              <span style={fieldLabel}>Data da desistência</span>
              <input style={fieldInput} type="date" value={desData} max={hojeISO()} onChange={(e) => setDesData(e.target.value)} />
            </label>
            {desErro && <div style={{ ...errorBox, marginTop: 12, marginBottom: 0 }}>{desErro}</div>}
            <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", marginTop: 16 }}>
              <button style={btnOutline} disabled={desSalvando} onClick={() => setDesistindo(null)}>Cancelar</button>
              <button style={{ ...btnCoral, opacity: desSalvando ? 0.6 : 1 }} disabled={desSalvando} onClick={confirmarDesistencia}>
                {desSalvando ? "Salvando…" : "Confirmar desistência"}
              </button>
            </div>
          </div>
        </div>
      )}
    </TurmaPageShell>
  );
}

/* ── Estilos ─────────────────────────────── */
const errorBox   = { background: colors.dangerLight,  color: colors.dangerText,  border: "1px solid #fecaca", borderRadius: 10, padding: "10px 14px", fontSize: 13, fontWeight: 600, marginBottom: 12 };
const successBox = { background: colors.successLight, color: colors.successText, border: "1px solid #bbf7d0", borderRadius: 10, padding: "10px 14px", fontSize: 13, fontWeight: 600, marginBottom: 12 };

const kpiRow  = { display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", marginBottom: 14 };
const kpiChip = { display: "flex", flexDirection: "column", alignItems: "flex-start", gap: 2, background: "#fff", border: "1px solid #e9eef4", borderRadius: 12, padding: "10px 16px" };

const linkPerfil = { color: colors.accent, fontWeight: 700, fontSize: 12, textDecoration: "none", whiteSpace: "nowrap" };
const btnCoral   = { background: colors.accent, color: "#fff", border: 0, borderRadius: 10, padding: "9px 18px", cursor: "pointer", fontWeight: 700, fontSize: 13 };
const btnOutline = { background: "#fff", color: "#334155", border: "1px solid #e2e8f0", borderRadius: 10, padding: "8px 14px", cursor: "pointer", fontWeight: 600, fontSize: 13 };
const btnGhost   = { background: "#f8fafc", color: "#94a3b8", border: "1px solid #e9eef4", borderRadius: 10, padding: "8px 14px", cursor: "pointer", fontWeight: 600, fontSize: 13 };

const secaoCard   = { background: "#fff", border: "1px solid #e9eef4", borderRadius: 14, padding: 18, marginBottom: 12 };
const secaoHeader = { display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 14 };
const secaoTitulo = { fontSize: 15, fontWeight: 800, color: "#0f172a" };
const secaoSub    = { fontSize: 13, color: "#94a3b8", marginTop: 2 };
const contagem    = { fontSize: 13, color: "#94a3b8", fontWeight: 500 };

const importRow  = { display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", marginBottom: 8 };
const helperText = { margin: 0, fontSize: 12, color: "#94a3b8" };

const formGrid   = { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: 12, marginTop: 14 };
const fieldWrap  = { display: "flex", flexDirection: "column", gap: 5 };
const fieldLabel = { fontSize: 11, fontWeight: 700, color: "#64748b", textTransform: "uppercase", letterSpacing: ".04em" };
const fieldInput = { height: 38, borderRadius: 10, border: "1px solid #e2e8f0", padding: "0 10px", fontSize: 13, color: "#334155", outline: "none", boxSizing: "border-box" };

const tabelaCard   = { background: "#fff", border: "1px solid #e9eef4", borderRadius: 14, padding: 18 };
const tabelaHeader = { display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14, flexWrap: "wrap", gap: 10 };
const searchInput  = { height: 36, paddingLeft: 32, paddingRight: 10, borderRadius: 10, border: "1px solid #e2e8f0", background: "#f8fafc", fontSize: 13, color: "#334155", outline: "none", width: 220 };

const tableWrap = { overflowX: "auto" };
const table     = { width: "100%", borderCollapse: "collapse" };
const th        = { textAlign: "left", padding: "9px 12px", borderBottom: "1px solid #f1f5f9", fontSize: 11, fontWeight: 700, color: "#94a3b8", textTransform: "uppercase", letterSpacing: ".04em", whiteSpace: "nowrap" };
const td        = { padding: "10px 12px", borderBottom: "1px solid #f8fafc", fontSize: 13, color: "#334155", verticalAlign: "middle" };
const tdVazio   = { padding: "24px 12px", textAlign: "center", color: "#94a3b8", fontSize: 13 };

const btnDesistencia = { background: colors.warningLight, color: colors.warningText, border: "1px solid #fde68a", borderRadius: 8, padding: "5px 10px", cursor: "pointer", fontSize: 11, fontWeight: 700 };
const btnDesfazer    = { background: "#fff", color: "#334155", border: "1px solid #e2e8f0", borderRadius: 8, padding: "5px 10px", cursor: "pointer", fontSize: 11, fontWeight: 700 };
const overlay = { position: "fixed", inset: 0, background: "rgba(15,23,42,.45)", display: "flex", alignItems: "center", justifyContent: "center", padding: 16, zIndex: 1000 };
const modal   = { background: "#fff", borderRadius: 14, padding: 20, width: "100%", maxWidth: 440, boxShadow: "0 20px 50px rgba(15,23,42,.25)" };

const pill     = { display: "inline-block", borderRadius: 999, padding: "2px 9px", fontSize: 11, fontWeight: 700 };
const btnRemover = { background: colors.dangerLight, color: colors.dangerText, border: "1px solid #fecaca", borderRadius: 8, padding: "5px 10px", cursor: "pointer", fontSize: 11, fontWeight: 700, whiteSpace: "nowrap" };
