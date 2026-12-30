"use client";

/**
 * app/pessoas/page.js — "Localizar pessoa" (02/12/2026).
 *
 * Para a coordenação achar a pessoa que bloqueia a inclusão em turma (matrícula/CPF que já é de outra
 * pessoa, mesma matrícula em mais de um cadastro, nomes repetidos). O cadastro de pessoas não é a Gestão
 * de Usuários: quem só participa de treinamento não tem conta e por isso não aparece lá.
 * Consome GET /api/pessoas/localizar e GET /api/pessoas/repetidas (só leitura).
 * Coordenação também age daqui (03/12/2026): corrigir cadastro, mesclar duplicados, trocar quem está na turma e
 * excluir cadastro sem histórico (components/PessoaAcoes.js). Assistente de Treinamento só consulta.
 */

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import PortalShell from "../../components/PortalShell";
import PageHero from "../../components/PageHero";
import PessoaAcoes from "../../components/PessoaAcoes";
import { apiDownload, apiFetch, getStoredUser } from "../../services/api";
import { colors, radius } from "../../lib/theme";
import { formatDateBR } from "../../lib/date";

const PERFIS = ["coordenador", "assistente_treinamento", "super_admin"];

function fmtCpf(cpf) {
  const d = String(cpf || "");
  return /^\d{11}$/.test(d) ? `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}` : d;
}

function Selo({ children, tom = "neutro" }) {
  const tons = {
    neutro: { background: colors.neutralLight, color: colors.neutral },
    ok: { background: colors.successLight, color: colors.successText },
    aviso: { background: colors.warningLight, color: colors.warningText },
    erro: { background: colors.dangerLight, color: colors.dangerText },
    info: { background: colors.primaryLight, color: "#1e40af" },
  };
  return <span style={{ ...selo, ...tons[tom] }}>{children}</span>;
}

function LinhaConta({ conta }) {
  if (!conta) {
    return (
      <span style={{ fontSize: 12.5, color: colors.textSecondary }}>
        Sem conta de acesso — por isso não aparece em Gestão de Usuários.
      </span>
    );
  }
  return (
    <span style={{ fontSize: 12.5, color: colors.textSecondary }}>
      Conta de acesso: <strong>{conta.email}</strong> · {conta.perfil} · {conta.ativo ? "ativa" : "inativa"}
    </span>
  );
}

function CartaoPessoa({ p, destaque = false, mostrarOutras = true, podeAgir = false, sugestoes = null, onMudou }) {
  return (
    <div style={{ ...cartao, ...(destaque ? { borderColor: colors.warning } : null) }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap", alignItems: "baseline" }}>
        <strong style={{ fontSize: 15, color: colors.textPrimary }}>{p.nome}</strong>
        <Link href={`/pessoas/${p.id}`} style={linkAcao}>Abrir cadastro nº {p.id}</Link>
      </div>
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", margin: "8px 0" }}>
        <Selo tom={p.matricula ? "info" : "neutro"}>{p.matricula ? `Matrícula ${p.matricula}` : "Sem matrícula"}</Selo>
        <Selo>{p.cliente || "Sem cliente"}</Selo>
        {p.cpf ? <Selo>CPF {fmtCpf(p.cpf)}</Selo> : <Selo tom="aviso">Sem CPF</Selo>}
        <Selo tom={p.status_identidade === "confirmada" ? "ok" : "aviso"}>
          {p.status_identidade === "confirmada" ? "Identidade confirmada" : "Cadastro provisório"}
        </Selo>
        <Selo tom={p.turmas ? "ok" : "neutro"}>
          {p.turmas ? `${p.turmas} turma(s)${p.ultima_turma ? ` · última ${formatDateBR(p.ultima_turma)}` : ""}` : "Nenhuma turma"}
        </Selo>
      </div>
      <LinhaConta conta={p.conta} />
      {podeAgir && <PessoaAcoes pessoa={p} sugestoes={sugestoes || p.mesma_matricula || []} onMudou={onMudou} />}

      {mostrarOutras && p.mesma_matricula?.length > 0 && (
        <div style={{ marginTop: 12, paddingTop: 10, borderTop: `1px dashed ${colors.border}` }}>
          <div style={{ fontSize: 12.5, fontWeight: 800, color: colors.warningText, marginBottom: 8 }}>
            Outras {p.mesma_matricula.length} pessoa(s) com a mesma matrícula
          </div>
          <div style={{ display: "grid", gap: 8 }}>
            {p.mesma_matricula.map((o) => (
              <div key={o.id} style={{ ...cartao, background: colors.surfaceMuted, padding: "10px 12px" }}>
                <div style={{ display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap", alignItems: "baseline" }}>
                  <span>
                    <strong style={{ fontSize: 13.5 }}>{o.nome}</strong>{" "}
                    <Selo tom={o.nome_parecido ? "aviso" : "erro"}>{o.nome_parecido ? "nome parecido — provável duplicidade" : "nome diferente — outra pessoa"}</Selo>
                  </span>
                  <Link href={`/pessoas/${o.id}`} style={linkAcao}>Abrir cadastro nº {o.id}</Link>
                </div>
                <div style={{ fontSize: 12.5, color: colors.textSecondary, marginTop: 4 }}>
                  {o.cliente || "Sem cliente"} · {o.cpf ? `CPF ${fmtCpf(o.cpf)}` : "sem CPF"} · {o.turmas ? `${o.turmas} turma(s)` : "nenhuma turma"}
                  {" · "}{o.conta ? `conta ${o.conta.email}` : "sem conta de acesso"}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function AbaBuscar({ termoInicial, podeAgir }) {
  const [q, setQ] = useState(termoInicial || "");
  const [res, setRes] = useState(null);
  const [carregando, setCarregando] = useState(false);
  const [erro, setErro] = useState("");

  const buscar = useCallback(async (texto) => {
    const t = String(texto || "").trim();
    if (t.length < 2) { setErro("Digite pelo menos 2 caracteres."); setRes(null); return; }
    try {
      setCarregando(true); setErro("");
      setRes(await apiFetch(`/pessoas/localizar?q=${encodeURIComponent(t)}`));
    } catch (e) {
      setErro(e.message || "Não foi possível buscar.");
    } finally {
      setCarregando(false);
    }
  }, []);

  useEffect(() => { if (termoInicial) buscar(termoInicial); }, [termoInicial, buscar]);

  return (
    <>
      <form onSubmit={(e) => { e.preventDefault(); buscar(q); }} style={{ display: "flex", gap: 10, flexWrap: "wrap", marginBottom: 6 }}>
        <input
          value={q} onChange={(e) => setQ(e.target.value)} autoFocus
          placeholder="Nome, matrícula ou CPF (ex.: 153109, 0153109, 123.456.789-01)"
          style={campo} aria-label="Nome, matrícula ou CPF"
        />
        <button type="submit" style={btnPrimario} disabled={carregando}>{carregando ? "Buscando…" : "Localizar"}</button>
      </form>
      <p style={{ fontSize: 12.5, color: colors.textSecondary, margin: "0 0 16px" }}>
        A busca ignora acento e maiúscula, e a matrícula vale com ou sem zeros à esquerda. Mostra pessoas de qualquer cliente do seu ambiente.
      </p>

      {erro && <div style={alertaErro}>{erro}</div>}
      {res && res.itens.length === 0 && !carregando && (
        <div style={cartao}>Ninguém encontrado para “{res.termo}”. Se a pessoa deveria existir, tente só o sobrenome ou só os números da matrícula.</div>
      )}
      {res && res.itens.length > 0 && (
        <>
          <p style={{ fontSize: 13, color: colors.textSecondary, margin: "0 0 10px" }}>
            {res.itens.length} pessoa(s){res.pode_ter_mais ? ` (mostrando as primeiras ${res.limite}; refine a busca)` : ""}.
          </p>
          <div style={{ display: "grid", gap: 12 }}>
            {res.itens.map((p) => <CartaoPessoa key={p.id} p={p} destaque={p.mesma_matricula.some((o) => !o.nome_parecido)} podeAgir={podeAgir} onMudou={() => buscar(q)} />)}
          </div>
        </>
      )}
    </>
  );
}

function AbaRepetidas({ podeAgir }) {
  const [dados, setDados] = useState(null);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState("");
  const [filtro, setFiltro] = useState("pessoas_diferentes");
  const [baixando, setBaixando] = useState(false);

  // 30/12/2026 — turma x cadastro: linhas de turma com matrícula diferente da do cadastro e pessoas com nomes diferentes.
  const baixarDivergencias = async () => {
    try {
      setBaixando(true); setErro("");
      await apiDownload("/pessoas/divergencias?formato=xlsx", "divergencias-matriculas-turmas.xlsx");
    } catch (e) {
      setErro(e.message || "Não foi possível baixar o relatório.");
    } finally {
      setBaixando(false);
    }
  };

  const carregar = useCallback(async () => {
    try {
      setCarregando(true); setErro("");
      setDados(await apiFetch("/pessoas/repetidas"));
    } catch (e) {
      setErro(e.message || "Não foi possível listar.");
    } finally {
      setCarregando(false);
    }
  }, []);

  useEffect(() => { carregar(); }, [carregar]);

  const grupos = (dados?.grupos || []).filter((g) => filtro === "todas" || g.tipo === filtro);

  return (
    <>
      <p style={{ fontSize: 13, color: colors.textSecondary, margin: "0 0 12px" }}>
        Matrículas que aparecem em mais de um cadastro. <strong>Pessoas diferentes</strong> são as que bloqueiam a inclusão em turma;
        <strong> provável duplicidade</strong> é a mesma pessoa cadastrada duas vezes (nomes parecidos).
      </p>
      {erro && <div style={alertaErro}>{erro}</div>}
      {carregando && !dados && <p style={{ color: colors.textSecondary }}>Procurando…</p>}
      {dados && (
        <>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 14 }}>
            {[
              ["pessoas_diferentes", `Pessoas diferentes (${dados.pessoas_diferentes})`],
              ["provavel_duplicidade", `Provável duplicidade (${dados.provavel_duplicidade})`],
              ["todas", `Todas (${dados.total})`],
            ].map(([k, rotulo]) => (
              <button key={k} onClick={() => setFiltro(k)} style={filtro === k ? btnAba : btnAbaOff}>{rotulo}</button>
            ))}
            <button onClick={carregar} style={btnAbaOff}>↻ Atualizar</button>
            <button onClick={baixarDivergencias} disabled={baixando} style={btnAbaOff} title="Linhas de turma com matrícula diferente da do cadastro e pessoas ligadas a nomes diferentes">
              {baixando ? "Gerando…" : "⬇ Baixar divergências turma × cadastro (Excel)"}
            </button>
          </div>
          {dados.cortado && <div style={alertaAviso}>Há mais grupos do que o limite da tela; resolva os primeiros e atualize.</div>}
          {grupos.length === 0 && <div style={cartao}>Nenhuma matrícula repetida nesta categoria. ✓</div>}
          <div style={{ display: "grid", gap: 14 }}>
            {grupos.map((g) => (
              <div key={g.matricula} style={{ ...cartao, borderColor: g.tipo === "pessoas_diferentes" ? colors.warning : colors.border }}>
                <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", marginBottom: 10 }}>
                  <strong style={{ fontSize: 15 }}>Matrícula {g.matricula}</strong>
                  <Selo tom={g.tipo === "pessoas_diferentes" ? "erro" : "aviso"}>
                    {g.tipo === "pessoas_diferentes" ? "pessoas diferentes" : "provável duplicidade"}
                  </Selo>
                  <Selo>{g.pessoas.length} cadastros</Selo>
                </div>
                <div style={{ display: "grid", gap: 8 }}>
                  {g.pessoas.map((p) => <CartaoPessoa key={p.id} p={p} mostrarOutras={false} podeAgir={podeAgir} sugestoes={g.pessoas.filter((o) => o.id !== p.id)} onMudou={carregar} />)}
                </div>
              </div>
            ))}
          </div>
        </>
      )}
    </>
  );
}

export default function LocalizarPessoaPage() {
  const router = useRouter();
  const [aba, setAba] = useState("buscar");
  const [termoInicial, setTermoInicial] = useState("");
  const [pronto, setPronto] = useState(false);
  const [podeAgir, setPodeAgir] = useState(false);

  useEffect(() => {
    const user = getStoredUser();
    if (!PERFIS.includes(String(user?.perfil || "").toLowerCase())) {
      router.replace("/inicio");
      return;
    }
    setPodeAgir(["coordenador", "super_admin"].includes(String(user?.perfil || "").toLowerCase()));
    try {
      const params = new URLSearchParams(window.location.search);
      if (params.get("q")) setTermoInicial(params.get("q"));
      if (params.get("aba") === "repetidas") setAba("repetidas");
    } catch (_) { /* sem query string */ }
    setPronto(true);
  }, [router]);

  return (
    <PortalShell>
      <div style={pagina}>
        <PageHero
          title="Localizar pessoa"
          subtitle="Ache quem está por trás de um bloqueio de matrícula ou CPF ao incluir participantes em turmas"
        />
        <div style={{ display: "flex", gap: 8, margin: "18px 0" }}>
          <button onClick={() => setAba("buscar")} style={aba === "buscar" ? btnAba : btnAbaOff}>Buscar pessoa</button>
          <button onClick={() => setAba("repetidas")} style={aba === "repetidas" ? btnAba : btnAbaOff}>Matrículas repetidas</button>
        </div>
        {pronto && aba === "buscar" && <AbaBuscar termoInicial={termoInicial} podeAgir={podeAgir} />}
        {pronto && aba === "repetidas" && <AbaRepetidas podeAgir={podeAgir} />}
        <p style={{ fontSize: 12, color: colors.textMuted, marginTop: 24 }}>
          Este cadastro é o de <strong>pessoas</strong> (quem participa de treinamentos). A Gestão de Usuários lista só quem tem conta de acesso ao portal.{" "}
          {podeAgir
            ? "Aqui você corrige, mescla duplicados, troca quem está na turma e exclui cadastro sem histórico. Mesclar e trocar mostram uma prévia antes de gravar."
            : "Seu perfil só consulta; corrigir, mesclar e excluir ficam com a Coordenação."}
        </p>
      </div>
    </PortalShell>
  );
}

const pagina = { padding: "28px 32px", maxWidth: 1000, margin: "0 auto" };
const cartao = { background: "#fff", borderRadius: 14, padding: 16, border: `1px solid ${colors.border}`, boxShadow: "0 1px 4px rgba(0,0,0,.05)", fontSize: 13.5 };
const campo = { flex: "1 1 320px", padding: "11px 14px", border: `1px solid ${colors.border}`, borderRadius: 8, fontSize: 14, minWidth: 0 };
const btnPrimario = { padding: "11px 20px", background: colors.primary, color: "#fff", border: "none", borderRadius: 8, cursor: "pointer", fontSize: 14, fontWeight: 800 };
const btnAba = { padding: "9px 16px", background: colors.navy, color: "#fff", border: `1px solid ${colors.navy}`, borderRadius: radius.pill, cursor: "pointer", fontSize: 13, fontWeight: 700 };
const btnAbaOff = { ...btnAba, background: "#fff", color: colors.textPrimary, border: `1px solid ${colors.border}` };
const selo = { fontSize: 11.5, fontWeight: 700, padding: "3px 9px", borderRadius: radius.pill, whiteSpace: "nowrap" };
const linkAcao = { fontSize: 12.5, fontWeight: 700, color: colors.primary, textDecoration: "none" };
const alertaErro = { background: colors.dangerLight, color: colors.dangerText, border: "1px solid #fecaca", borderRadius: 10, padding: "12px 16px", margin: "12px 0", fontSize: 13.5 };
const alertaAviso = { background: colors.warningLight, color: colors.warningText, borderRadius: 10, padding: "10px 14px", fontSize: 13, marginBottom: 12 };
