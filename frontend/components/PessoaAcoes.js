"use client";

/**
 * PessoaAcoes.js — ações da tela "Localizar pessoa" (03/12/2026). Só coordenação.
 * Corrigir cadastro · Mesclar duplicados · Trocar quem está na turma · Excluir cadastro sem histórico.
 * Mesclar e trocar sempre mostram a prévia (nada é gravado) antes do botão de confirmar.
 */

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { apiFetch } from "../services/api";
import { colors, radius } from "../lib/theme";
import { formatDateBR } from "../lib/date";

function fmtCpf(cpf) {
  const d = String(cpf || "");
  return /^\d{11}$/.test(d) ? `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}` : d;
}

function Janela({ titulo, onFechar, children, largura = 640 }) {
  useEffect(() => {
    const esc = (e) => { if (e.key === "Escape") onFechar(); };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onFechar]);
  return (
    <div style={fundo} onClick={onFechar} role="presentation">
      <div style={{ ...caixa, maxWidth: largura }} role="dialog" aria-modal="true" aria-label={titulo} onClick={(e) => e.stopPropagation()}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, marginBottom: 14 }}>
          <h2 style={{ margin: 0, fontSize: 18, color: colors.textPrimary }}>{titulo}</h2>
          <button type="button" onClick={onFechar} style={btnFechar} aria-label="Fechar">✕</button>
        </div>
        {children}
      </div>
    </div>
  );
}

function ResumoPessoa({ p }) {
  return (
    <div style={{ fontSize: 13.5 }}>
      <strong>{p.nome}</strong> <span style={{ color: colors.textSecondary }}>· cadastro nº {p.id}</span>
      <div style={{ fontSize: 12.5, color: colors.textSecondary }}>
        {p.matricula ? `matrícula ${p.matricula}` : "sem matrícula"} · {p.cliente || "sem cliente"} · {p.cpf ? `CPF ${fmtCpf(p.cpf)}` : "sem CPF"}
      </div>
    </div>
  );
}

// Procura outra pessoa do ambiente (mesma busca da tela) e devolve a escolhida.
function BuscaPessoa({ excluirId, sugestoes = [], onEscolher }) {
  const [q, setQ] = useState("");
  const [itens, setItens] = useState(null);
  const [erro, setErro] = useState("");
  const buscar = useCallback(async () => {
    const t = q.trim();
    if (t.length < 2) { setErro("Digite pelo menos 2 caracteres."); return; }
    try { setErro(""); const r = await apiFetch(`/pessoas/localizar?q=${encodeURIComponent(t)}`); setItens(r.itens); }
    catch (e) { setErro(e.message || "Não foi possível buscar."); }
  }, [q]);
  const lista = (itens || sugestoes).filter((p) => p.id !== excluirId);
  return (
    <div>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <input value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); buscar(); } }}
          placeholder="Nome, matrícula ou CPF da outra pessoa" style={campo} aria-label="Buscar outra pessoa" />
        <button type="button" onClick={buscar} style={btnSec}>Buscar</button>
      </div>
      {erro && <div style={{ ...aviso, marginTop: 8 }}>{erro}</div>}
      {!itens && sugestoes.length > 0 && <div style={{ fontSize: 12.5, color: colors.textSecondary, margin: "10px 0 4px" }}>Com a mesma matrícula:</div>}
      <div style={{ display: "grid", gap: 6, marginTop: 8, maxHeight: 220, overflowY: "auto" }}>
        {lista.map((p) => (
          <button key={p.id} type="button" onClick={() => onEscolher(p)} style={linhaEscolha}>
            <ResumoPessoa p={p} />
          </button>
        ))}
        {itens && lista.length === 0 && <div style={{ fontSize: 13, color: colors.textSecondary }}>Ninguém encontrado.</div>}
      </div>
    </div>
  );
}

/* ─────────── Corrigir ─────────── */
function Corrigir({ pessoa, onFechar, onFeito, abrirMesclar }) {
  const [f, setF] = useState({ nome: pessoa.nome || "", matricula: pessoa.matricula || "", cpf: pessoa.cpf ? fmtCpf(pessoa.cpf) : "", cliente: pessoa.cliente || "" });
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState("");
  const [conflito, setConflito] = useState(null);
  const [ok, setOk] = useState("");
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));

  async function salvar(e) {
    e.preventDefault();
    try {
      setSalvando(true); setErro(""); setConflito(null); setOk("");
      const r = await apiFetch(`/pessoas/${pessoa.id}`, { method: "PATCH", body: JSON.stringify(f) });
      if (!r.alterado) { setOk("Nada mudou."); return; }
      setOk(r.nome_nas_turmas_mantido
        ? "Cadastro corrigido. Nas turmas, o nome continua como estava (a presença e o certificado dependem dele); matrícula e CPF foram atualizados."
        : "Cadastro corrigido.");
      onFeito();
    } catch (err) {
      setErro(err.message || "Não foi possível corrigir. Nada foi alterado.");
      if (err?.dados?.conflito) setConflito(err.dados.conflito);
    } finally { setSalvando(false); }
  }

  return (
    <Janela titulo={`Corrigir cadastro nº ${pessoa.id}`} onFechar={onFechar}>
      <form onSubmit={salvar} style={{ display: "grid", gap: 12 }}>
        <label style={rotulo}>Nome<input value={f.nome} onChange={set("nome")} style={campo} /></label>
        <label style={rotulo}>Matrícula<input value={f.matricula} onChange={set("matricula")} style={campo} /></label>
        <label style={rotulo}>CPF (11 números; deixe em branco para tirar)<input value={f.cpf} onChange={set("cpf")} style={campo} inputMode="numeric" /></label>
        <label style={rotulo}>Cliente<input value={f.cliente} onChange={set("cliente")} style={campo} /></label>
        {erro && (
          <div style={alertaErro}>
            {erro}
            {conflito && (
              <div style={{ marginTop: 8, display: "flex", gap: 8, flexWrap: "wrap" }}>
                <Link href={`/pessoas/${conflito.id}`} target="_blank" style={linkAcao}>Abrir cadastro nº {conflito.id}</Link>
                <button type="button" style={btnSec} onClick={() => abrirMesclar(conflito)}>É a mesma pessoa: mesclar…</button>
              </div>
            )}
          </div>
        )}
        {ok && <div style={alertaOk}>{ok}</div>}
        <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
          <button type="button" onClick={onFechar} style={btnSec}>Fechar</button>
          <button type="submit" disabled={salvando} style={btnPrim}>{salvando ? "Salvando…" : "Salvar correção"}</button>
        </div>
      </form>
    </Janela>
  );
}

/* ─────────── Mesclar ─────────── */
function Mesclar({ pessoa, sugestoes, inicial, onFechar, onFeito }) {
  const [outra, setOutra] = useState(inicial || null);
  const [manterEsta, setManterEsta] = useState(true);
  const [previa, setPrevia] = useState(null);
  const [erro, setErro] = useState("");
  const [entendi, setEntendi] = useState(false);
  const [gravando, setGravando] = useState(false);
  const [feito, setFeito] = useState(null);

  const manter = outra ? (manterEsta ? pessoa : outra) : null;
  const remover = outra ? (manterEsta ? outra : pessoa) : null;

  useEffect(() => {
    let vivo = true;
    async function ver() {
      if (!manter) return;
      try {
        setErro(""); setPrevia(null); setEntendi(false);
        const r = await apiFetch("/pessoas/mesclar", { method: "POST", body: JSON.stringify({ manter_id: manter.id, remover_id: remover.id }) });
        if (vivo) setPrevia(r);
      } catch (e) { if (vivo) setErro(e.message || "Não foi possível montar a prévia."); }
    }
    ver();
    return () => { vivo = false; };
  }, [manter?.id, remover?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  async function mesclar() {
    try {
      setGravando(true); setErro("");
      const r = await apiFetch("/pessoas/mesclar", { method: "POST", body: JSON.stringify({ manter_id: manter.id, remover_id: remover.id, confirmar: true }) });
      if (!r.mesclado) { setErro(r.bloqueios?.join(" ") || "Não foi possível mesclar."); return; }
      setFeito(r); onFeito();
    } catch (e) { setErro(e.message || "Não foi possível mesclar. Nada foi alterado."); }
    finally { setGravando(false); }
  }

  return (
    <Janela titulo="Mesclar cadastros da mesma pessoa" onFechar={onFechar} largura={720}>
      {feito ? (
        <>
          <div style={alertaOk}>Pronto. O cadastro nº {feito.remover.id} foi juntado ao nº {feito.manter.id}.</div>
          <ul style={{ fontSize: 13.5, paddingLeft: 18 }}>{feito.movimentos.map((m) => <li key={m.tabela}>{m.linhas} {m.rotulo}</li>)}</ul>
          <div style={{ textAlign: "right" }}><button type="button" onClick={onFechar} style={btnPrim}>Fechar</button></div>
        </>
      ) : (
        <>
          <div style={{ fontSize: 13, color: colors.textSecondary, marginBottom: 10 }}>Este cadastro:</div>
          <div style={bloco}><ResumoPessoa p={pessoa} /></div>

          <div style={{ fontSize: 13, color: colors.textSecondary, margin: "14px 0 8px" }}>Juntar com:</div>
          {outra ? (
            <div style={{ ...bloco, display: "flex", justifyContent: "space-between", gap: 10, alignItems: "center" }}>
              <ResumoPessoa p={outra} />
              <button type="button" onClick={() => { setOutra(null); setPrevia(null); }} style={btnSec}>Trocar</button>
            </div>
          ) : (
            <BuscaPessoa excluirId={pessoa.id} sugestoes={sugestoes} onEscolher={setOutra} />
          )}

          {outra && (
            <div style={{ margin: "14px 0" }}>
              <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 6 }}>Qual cadastro fica?</div>
              <label style={opcao}><input type="radio" checked={manterEsta} onChange={() => setManterEsta(true)} /> Fica o nº {pessoa.id} ({pessoa.nome}); o nº {outra.id} é removido</label>
              <label style={opcao}><input type="radio" checked={!manterEsta} onChange={() => setManterEsta(false)} /> Fica o nº {outra.id} ({outra.nome}); o nº {pessoa.id} é removido</label>
            </div>
          )}

          {erro && <div style={alertaErro}>{erro}</div>}
          {outra && !previa && !erro && <div style={{ fontSize: 13, color: colors.textSecondary }}>Montando a prévia…</div>}
          {previa && (
            <div style={{ ...bloco, background: "#fff" }}>
              <div style={{ fontWeight: 800, marginBottom: 6 }}>Prévia (nada foi gravado ainda)</div>
              {previa.movimentos.length > 0
                ? <ul style={{ margin: "0 0 8px", paddingLeft: 18, fontSize: 13.5 }}>{previa.movimentos.map((m) => <li key={m.tabela}>{m.linhas} {m.rotulo} passa(m) para o nº {previa.manter.id}</li>)}</ul>
                : <div style={{ fontSize: 13.5, marginBottom: 8 }}>O cadastro removido não tem nenhum vínculo para levar.</div>}
              <div style={{ fontSize: 13 }}>
                Cadastro que fica: <strong>{previa.resultado.nome}</strong> · {previa.resultado.matricula ? `matrícula ${previa.resultado.matricula}` : "sem matrícula"} · {previa.resultado.cpf ? `CPF ${fmtCpf(previa.resultado.cpf)}` : "sem CPF"} · {previa.resultado.cliente || "sem cliente"}
              </div>
              {previa.avisos.map((a, i) => <div key={i} style={{ fontSize: 12.5, color: colors.textSecondary, marginTop: 6 }}>{a}</div>)}
              {previa.bloqueios.length > 0 && (
                <div style={{ ...alertaErro, marginTop: 10 }}>
                  Não dá para mesclar assim:
                  <ul style={{ margin: "6px 0 0", paddingLeft: 18 }}>{previa.bloqueios.map((b, i) => <li key={i}>{b}</li>)}</ul>
                </div>
              )}
            </div>
          )}

          {previa?.pode_mesclar && (
            <label style={{ ...opcao, marginTop: 12 }}>
              <input type="checkbox" checked={entendi} onChange={(e) => setEntendi(e.target.checked)} />
              Entendi que mesclar não pode ser desfeito.
            </label>
          )}
          <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", marginTop: 14 }}>
            <button type="button" onClick={onFechar} style={btnSec}>Cancelar</button>
            <button type="button" disabled={!previa?.pode_mesclar || !entendi || gravando} onClick={mesclar} style={{ ...btnPerigo, opacity: !previa?.pode_mesclar || !entendi || gravando ? 0.5 : 1 }}>
              {gravando ? "Mesclando…" : "Mesclar cadastros"}
            </button>
          </div>
        </>
      )}
    </Janela>
  );
}

/* ─────────── Trocar na turma ─────────── */
function Trocar({ pessoa, onFechar, onFeito }) {
  const [dados, setDados] = useState(null);
  const [erro, setErro] = useState("");
  const [turma, setTurma] = useState(null);
  const [destino, setDestino] = useState(null);
  const [previa, setPrevia] = useState(null);
  const [gravando, setGravando] = useState(false);
  const [feito, setFeito] = useState(false);

  const carregar = useCallback(async () => {
    try { setDados(await apiFetch(`/pessoas/${pessoa.id}/turmas`)); }
    catch (e) { setErro(e.message || "Não foi possível listar as turmas."); }
  }, [pessoa.id]);
  useEffect(() => { carregar(); }, [carregar]);

  useEffect(() => {
    let vivo = true;
    async function ver() {
      if (!turma || !destino) return;
      try {
        setErro(""); setPrevia(null);
        const r = await apiFetch("/pessoas/trocar-na-turma", { method: "POST", body: JSON.stringify({ participante_id: turma.participante_id, pessoa_destino_id: destino.id }) });
        if (vivo) setPrevia(r);
      } catch (e) { if (vivo) setErro(e.message || "Não foi possível montar a prévia."); }
    }
    ver();
    return () => { vivo = false; };
  }, [turma?.participante_id, destino?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  async function trocar() {
    try {
      setGravando(true); setErro("");
      const r = await apiFetch("/pessoas/trocar-na-turma", { method: "POST", body: JSON.stringify({ participante_id: turma.participante_id, pessoa_destino_id: destino.id, confirmar: true }) });
      if (!r.trocado) { setErro(r.bloqueios?.join(" ") || "Não foi possível trocar."); return; }
      setFeito(true); onFeito();
    } catch (e) { setErro(e.message || "Não foi possível trocar. Nada foi alterado."); }
    finally { setGravando(false); }
  }

  return (
    <Janela titulo={`Trocar quem está na turma — ${pessoa.nome}`} onFechar={onFechar} largura={720}>
      {feito ? (
        <>
          <div style={alertaOk}>Pronto. {destino.nome} entrou no lugar de {pessoa.nome} na turma nº {turma.treinamento_id}.</div>
          <div style={{ textAlign: "right" }}><button type="button" onClick={onFechar} style={btnPrim}>Fechar</button></div>
        </>
      ) : !turma ? (
        <>
          <div style={{ fontSize: 13, color: colors.textSecondary, marginBottom: 10 }}>Em qual turma esta pessoa foi colocada por engano?</div>
          {erro && <div style={alertaErro}>{erro}</div>}
          {!dados && !erro && <div style={{ fontSize: 13 }}>Carregando…</div>}
          {dados && dados.turmas.length === 0 && <div style={{ fontSize: 13.5 }}>Esta pessoa não está em nenhuma turma.</div>}
          <div style={{ display: "grid", gap: 8 }}>
            {dados?.turmas.map((t) => (
              <div key={t.participante_id} style={{ ...bloco, display: "flex", justifyContent: "space-between", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
                <div style={{ fontSize: 13.5 }}>
                  <strong>Turma nº {t.treinamento_id} · {t.tema}</strong>
                  <div style={{ fontSize: 12.5, color: colors.textSecondary }}>{t.cliente || "sem cliente"}{t.data ? ` · ${formatDateBR(t.data)}` : ""}</div>
                  {!t.pode_trocar && <div style={{ fontSize: 12.5, color: colors.warningText, marginTop: 4 }}>Não dá para trocar: {t.motivos.join("; ")}. Se é a mesma pessoa, use Mesclar.</div>}
                </div>
                <button type="button" disabled={!t.pode_trocar} onClick={() => setTurma(t)} style={{ ...btnSec, opacity: t.pode_trocar ? 1 : 0.5 }}>Trocar nesta turma</button>
              </div>
            ))}
          </div>
        </>
      ) : (
        <>
          <div style={bloco}><strong>Turma nº {turma.treinamento_id} · {turma.tema}</strong><div style={{ fontSize: 12.5, color: colors.textSecondary }}>Sai: {pessoa.nome} (cadastro nº {pessoa.id})</div></div>
          <div style={{ fontSize: 13, color: colors.textSecondary, margin: "14px 0 8px" }}>Quem entra no lugar:</div>
          {destino ? (
            <div style={{ ...bloco, display: "flex", justifyContent: "space-between", gap: 10, alignItems: "center" }}>
              <ResumoPessoa p={destino} />
              <button type="button" onClick={() => { setDestino(null); setPrevia(null); }} style={btnSec}>Trocar</button>
            </div>
          ) : <BuscaPessoa excluirId={pessoa.id} onEscolher={setDestino} />}
          {erro && <div style={{ ...alertaErro, marginTop: 10 }}>{erro}</div>}
          {previa && previa.bloqueios.length > 0 && (
            <div style={{ ...alertaErro, marginTop: 10 }}><ul style={{ margin: 0, paddingLeft: 18 }}>{previa.bloqueios.map((b, i) => <li key={i}>{b}</li>)}</ul></div>
          )}
          {previa?.pode_trocar && (
            <div style={{ ...bloco, background: "#fff", marginTop: 10, fontSize: 13.5 }}>
              <div style={{ fontWeight: 800, marginBottom: 4 }}>Prévia (nada foi gravado ainda)</div>
              Na turma, <strong>{previa.sai.nome}</strong> passa a ser <strong>{previa.entra.nome}</strong>{previa.entra.matricula ? ` (matrícula ${previa.entra.matricula})` : ""}. A chamada ainda em branco acompanha a nova pessoa.
            </div>
          )}
          <div style={{ display: "flex", gap: 8, justifyContent: "space-between", marginTop: 14 }}>
            <button type="button" onClick={() => { setTurma(null); setDestino(null); setPrevia(null); }} style={btnSec}>← Outra turma</button>
            <button type="button" disabled={!previa?.pode_trocar || gravando} onClick={trocar} style={{ ...btnPrim, opacity: !previa?.pode_trocar || gravando ? 0.5 : 1 }}>
              {gravando ? "Trocando…" : "Confirmar troca"}
            </button>
          </div>
        </>
      )}
    </Janela>
  );
}

/* ─────────── Excluir ─────────── */
function Excluir({ pessoa, onFechar, onFeito }) {
  const [imp, setImp] = useState(null);
  const [erro, setErro] = useState("");
  const [nome, setNome] = useState("");
  const [gravando, setGravando] = useState(false);
  const [feito, setFeito] = useState(false);

  useEffect(() => {
    let vivo = true;
    apiFetch(`/pessoas/${pessoa.id}/impacto-exclusao`).then((r) => { if (vivo) setImp(r); }).catch((e) => { if (vivo) setErro(e.message || "Não foi possível calcular o impacto."); });
    return () => { vivo = false; };
  }, [pessoa.id]);

  const confere = nome.trim().toLowerCase() === String(pessoa.nome || "").trim().toLowerCase();
  async function excluir() {
    try {
      setGravando(true); setErro("");
      await apiFetch(`/pessoas/${pessoa.id}`, { method: "DELETE", body: JSON.stringify({ confirmar: true }) });
      setFeito(true); onFeito();
    } catch (e) { setErro(e.message || "Não foi possível excluir."); }
    finally { setGravando(false); }
  }

  return (
    <Janela titulo={`Excluir cadastro nº ${pessoa.id}`} onFechar={onFechar}>
      {feito ? (
        <><div style={alertaOk}>Cadastro excluído.</div><div style={{ textAlign: "right" }}><button type="button" onClick={onFechar} style={btnPrim}>Fechar</button></div></>
      ) : (
        <>
          <div style={bloco}><ResumoPessoa p={pessoa} /></div>
          {erro && <div style={{ ...alertaErro, marginTop: 10 }}>{erro}</div>}
          {!imp && !erro && <div style={{ fontSize: 13, marginTop: 10 }}>Calculando o impacto…</div>}
          {imp && !imp.pode_excluir && (
            <div style={{ ...alertaErro, marginTop: 10 }}>
              Não pode ser excluído: tem histórico.
              <ul style={{ margin: "6px 0 0", paddingLeft: 18 }}>{imp.bloqueios.map((b, i) => <li key={i}>{b}</li>)}</ul>
              <div style={{ marginTop: 6 }}>Se for duplicado de outro cadastro, use Mesclar.</div>
            </div>
          )}
          {imp?.pode_excluir && (
            <>
              <p style={{ fontSize: 13.5 }}>Sem histórico. Vai tirar a pessoa de {imp.turmas.length} turma(s) e desativar {imp.contas.length} conta(s) de treinando. Não dá para desfazer.</p>
              <label style={rotulo}>Para confirmar, digite o nome: <strong>{pessoa.nome}</strong>
                <input value={nome} onChange={(e) => setNome(e.target.value)} style={campo} /></label>
            </>
          )}
          <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", marginTop: 14 }}>
            <button type="button" onClick={onFechar} style={btnSec}>Cancelar</button>
            {imp?.pode_excluir && (
              <button type="button" disabled={!confere || gravando} onClick={excluir} style={{ ...btnPerigo, opacity: !confere || gravando ? 0.5 : 1 }}>{gravando ? "Excluindo…" : "Excluir cadastro"}</button>
            )}
          </div>
        </>
      )}
    </Janela>
  );
}

/**
 * Botões de ação de um cartão de pessoa. `sugestoes` = outras pessoas com a mesma matrícula (para mesclar).
 * `onMudou` é chamado depois de qualquer gravação, para a tela recarregar a lista.
 */
export default function PessoaAcoes({ pessoa, sugestoes = [], onMudou }) {
  const [aberta, setAberta] = useState(null); // { tipo, extra }
  const fechar = () => setAberta(null);
  const botao = (tipo, rotuloBtn, extra) => (
    <button type="button" onClick={() => setAberta({ tipo, extra })} style={btnAcao}>{rotuloBtn}</button>
  );
  return (
    <>
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 12 }}>
        {botao("corrigir", "Corrigir cadastro")}
        {botao("mesclar", "Mesclar com outro…")}
        {botao("trocar", "Trocar na turma…")}
        {botao("excluir", "Excluir…")}
      </div>
      {aberta?.tipo === "corrigir" && (
        <Corrigir pessoa={pessoa} onFechar={fechar} onFeito={onMudou} abrirMesclar={(c) => setAberta({ tipo: "mesclar", extra: c })} />
      )}
      {aberta?.tipo === "mesclar" && (
        <Mesclar pessoa={pessoa} sugestoes={sugestoes} inicial={aberta.extra || null} onFechar={fechar} onFeito={onMudou} />
      )}
      {aberta?.tipo === "trocar" && <Trocar pessoa={pessoa} onFechar={fechar} onFeito={onMudou} />}
      {aberta?.tipo === "excluir" && <Excluir pessoa={pessoa} onFechar={fechar} onFeito={onMudou} />}
    </>
  );
}

const fundo = { position: "fixed", inset: 0, background: "rgba(15,23,42,.55)", display: "flex", alignItems: "flex-start", justifyContent: "center", padding: "6vh 16px", overflowY: "auto", zIndex: 1000 };
const caixa = { background: "#fff", borderRadius: radius.lg, padding: 22, width: "100%", boxShadow: "0 20px 50px rgba(0,0,0,.3)" };
const btnFechar = { background: "transparent", border: "none", fontSize: 18, cursor: "pointer", color: colors.textSecondary };
const campo = { flex: "1 1 240px", padding: "10px 12px", border: `1px solid ${colors.border}`, borderRadius: 8, fontSize: 14, minWidth: 0, width: "100%", boxSizing: "border-box" };
const rotulo = { display: "grid", gap: 6, fontSize: 13, fontWeight: 700, color: colors.textPrimary };
const bloco = { background: colors.surfaceMuted, border: `1px solid ${colors.border}`, borderRadius: 10, padding: "10px 12px" };
const opcao = { display: "flex", gap: 8, alignItems: "center", fontSize: 13.5, padding: "4px 0", cursor: "pointer" };
const linhaEscolha = { textAlign: "left", background: "#fff", border: `1px solid ${colors.border}`, borderRadius: 10, padding: "8px 12px", cursor: "pointer" };
const btnPrim = { padding: "10px 18px", background: colors.primary, color: "#fff", border: "none", borderRadius: 8, cursor: "pointer", fontSize: 14, fontWeight: 800 };
const btnSec = { padding: "9px 14px", background: "#fff", color: colors.textPrimary, border: `1px solid ${colors.border}`, borderRadius: 8, cursor: "pointer", fontSize: 13, fontWeight: 700 };
const btnPerigo = { padding: "10px 18px", background: colors.danger, color: "#fff", border: "none", borderRadius: 8, cursor: "pointer", fontSize: 14, fontWeight: 800 };
const btnAcao = { padding: "7px 12px", background: "#fff", color: colors.textPrimary, border: `1px solid ${colors.border}`, borderRadius: radius.pill, cursor: "pointer", fontSize: 12.5, fontWeight: 700 };
const linkAcao = { fontSize: 12.5, fontWeight: 700, color: colors.primary, textDecoration: "none" };
const alertaErro = { background: colors.dangerLight, color: colors.dangerText, border: "1px solid #fecaca", borderRadius: 10, padding: "10px 14px", fontSize: 13.5 };
const alertaOk = { background: colors.successLight, color: colors.successText, border: "1px solid #bbf7d0", borderRadius: 10, padding: "10px 14px", fontSize: 13.5, marginBottom: 10 };
const aviso = { background: colors.warningLight, color: colors.warningText, borderRadius: 10, padding: "8px 12px", fontSize: 13 };
