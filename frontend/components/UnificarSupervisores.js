"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import PortalShell from "./PortalShell";
import PageHero from "./PageHero";
import { apiFetch, getStoredUser } from "../services/api";
import { colors, radius } from "../lib/theme";

// Unificar supervisor duplicado (01/12/2026). Usado em Treinamentos (coordenador: só o próprio ambiente) e no painel Admin (Super Admin: todos).
// O mesmo supervisor aparece com grafias diferentes ("Âmilis" / "Amilis") nas turmas, nos participantes e nas
// jornadas. Aqui o Super Admin vê cada grupo, escolhe o nome certo e unifica tudo de uma vez, por ambiente.

const ROTULO_FONTE = { turmas: "turma(s)", participantes: "participante(s)", jornadas: "jornada(s)" };

function resumoFontes(v) {
  return Object.entries(v.por_fonte || {}).map(([k, n]) => `${n} ${ROTULO_FONTE[k] || k}`).join(" · ");
}

export default function UnificarSupervisores({ api = "/admin/unificar-supervisores", perfis = ["super_admin"], voltarHref = "/admin", voltarRotulo = "← Voltar ao painel" }) {
  const router = useRouter();
  const [dados, setDados] = useState(null);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState("");
  const [escolha, setEscolha] = useState({}); // id do grupo -> nome escolhido
  const [marcado, setMarcado] = useState({}); // id do grupo -> true/false
  const [confirmando, setConfirmando] = useState(false);
  const [gravando, setGravando] = useState(false);
  const [resultado, setResultado] = useState(null);

  const carregar = useCallback(async () => {
    try {
      setCarregando(true);
      const d = await apiFetch(api);
      setDados(d);
      const e = {}; const m = {};
      for (const g of d.grupos) { e[g.id] = g.sugerido; m[g.id] = true; }
      setEscolha(e); setMarcado(m);
      setErro("");
    } catch (e) {
      setErro(e.message || "Não consegui analisar os nomes dos supervisores.");
    } finally {
      setCarregando(false);
    }
  }, [api]);

  useEffect(() => {
    const user = getStoredUser();
    if (!perfis.includes(String(user?.perfil || "").toLowerCase())) {
      router.replace("/inicio");
      return;
    }
    carregar();
  }, [carregar, router, perfis]);

  const selecionados = useMemo(() => (dados?.grupos || []).filter((g) => marcado[g.id]), [dados, marcado]);

  async function unificar() {
    try {
      setGravando(true); setErro("");
      const r = await apiFetch(api, {
        method: "POST",
        body: JSON.stringify({ decisoes: selecionados.map((g) => ({ id: g.id, canonico: escolha[g.id] })) }),
      });
      setResultado(r);
      setConfirmando(false);
      await carregar();
    } catch (e) {
      setErro(e.message || "Não foi possível unificar. Nada foi alterado.");
      setConfirmando(false);
    } finally {
      setGravando(false);
    }
  }

  return (
    <PortalShell>
      <div style={pagina}>
        <PageHero
          title="Unificar supervisores"
          subtitle="Nomes iguais escritos de jeitos diferentes (com e sem acento, maiúscula/minúscula) viram um só"
          icon="🧹"
          actions={
            <>
              <button style={btnHero} onClick={carregar}>↻ Atualizar</button>
              <button style={btnHero} onClick={() => router.push(voltarHref)}>{voltarRotulo}</button>
            </>
          }
        />

        {erro && <div style={alertaErro}>{erro}</div>}
        {resultado && (
          <div style={alertaOk}>
            Pronto: {resultado.unificados} nome(s) unificado(s).{" "}
            {resultado.detalhe.map((d) => `${d.variantes.join(" / ")} → ${d.canonico}`).join(" · ")}
          </div>
        )}
        {carregando && !dados && <p style={{ color: colors.textSecondary }}>Analisando…</p>}

        {dados && dados.grupos.length === 0 && !carregando && (
          <div style={secao}>Nenhum supervisor duplicado encontrado nas turmas, nos participantes e nas jornadas. ✓</div>
        )}

        {dados && dados.grupos.length > 0 && (
          <>
            <p style={{ color: colors.textSecondary, fontSize: 13.5, margin: "16px 0" }}>
              Encontrei {dados.grupos.length} grupo(s). Em cada um, escolha o nome certo (já deixei marcado o do cadastro de usuários, ou o acentuado).
              Cada ambiente é tratado separadamente: nada é misturado entre ambientes.
            </p>

            {dados.grupos.map((g) => (
              <div key={g.id} style={{ ...secao, opacity: marcado[g.id] ? 1 : 0.55 }}>
                <label style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 10, cursor: "pointer" }}>
                  <input type="checkbox" checked={!!marcado[g.id]} onChange={(e) => setMarcado((m) => ({ ...m, [g.id]: e.target.checked }))} />
                  <span style={{ fontWeight: 800, color: colors.textPrimary }}>{g.empresa}</span>
                </label>

                {g.cadastro_duplicado && (
                  <div style={{ ...alertaAviso, marginBottom: 10 }}>
                    ⚠ Há duas contas de supervisor com este nome no cadastro de usuários ({g.cadastro.join(" / ")}). Unifique as contas na tela de Usuários também.
                  </div>
                )}

                {g.opcoes.map((nome) => {
                  const v = g.variantes.find((x) => x.texto === nome || x.texto.replace(/\s+/g, " ").trim() === nome);
                  const noCadastro = g.cadastro.includes(nome);
                  return (
                    <label key={nome} style={linhaOpcao}>
                      <input
                        type="radio" name={g.id} checked={escolha[g.id] === nome} disabled={!marcado[g.id]}
                        onChange={() => setEscolha((e) => ({ ...e, [g.id]: nome }))}
                      />
                      <span style={{ fontWeight: 700 }}>{nome}</span>
                      {noCadastro && <span style={{ ...pill, background: colors.successLight, color: colors.successText }}>cadastro de usuários</span>}
                      <span style={{ color: colors.textSecondary, fontSize: 12.5 }}>
                        {v ? resumoFontes(v) : "não usado hoje nas turmas"}
                      </span>
                    </label>
                  );
                })}
              </div>
            ))}

            <div style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap", margin: "8px 0 32px" }}>
              {!confirmando ? (
                <button style={btnPrimario} disabled={!selecionados.length || gravando} onClick={() => setConfirmando(true)}>
                  Unificar {selecionados.length} grupo(s)…
                </button>
              ) : (
                <>
                  <span style={{ fontSize: 13.5, color: colors.textPrimary }}>
                    Vou trocar o nome nas turmas, participantes e jornadas dos {selecionados.length} grupo(s) marcados. Confirma?
                  </span>
                  <button style={btnPerigo} disabled={gravando} onClick={unificar}>{gravando ? "Unificando…" : "Sim, unificar"}</button>
                  <button style={btnSecundario} disabled={gravando} onClick={() => setConfirmando(false)}>Cancelar</button>
                </>
              )}
            </div>
          </>
        )}
      </div>
    </PortalShell>
  );
}

const pagina = { padding: "28px 32px", maxWidth: 1000, margin: "0 auto" };
const btnHero = {
  padding: "10px 16px", background: "rgba(255,255,255,0.12)", color: "#fff",
  border: "1px solid rgba(255,255,255,0.25)", borderRadius: 8, cursor: "pointer",
  fontSize: 13, fontWeight: 700, whiteSpace: "nowrap",
};
const alertaErro = { background: colors.dangerLight, color: colors.dangerText, border: "1px solid #fecaca", borderRadius: 10, padding: "12px 16px", margin: "16px 0", fontSize: 13.5 };
const alertaOk = { background: colors.successLight, color: colors.successText, border: "1px solid #bbf7d0", borderRadius: 10, padding: "12px 16px", margin: "16px 0", fontSize: 13.5 };
const alertaAviso = { background: colors.warningLight, color: colors.warningText, borderRadius: 10, padding: "10px 14px", fontSize: 13 };
const secao = { background: "#fff", borderRadius: 14, padding: 20, marginBottom: 14, boxShadow: "0 1px 4px rgba(0,0,0,.06)", border: "1px solid #f3f4f6" };
const linhaOpcao = { display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", padding: "8px 4px", cursor: "pointer", borderTop: "1px solid #f3f4f6" };
const pill = { fontSize: 11, fontWeight: 800, padding: "3px 9px", borderRadius: radius.pill, whiteSpace: "nowrap" };
const btnPrimario = { padding: "11px 20px", background: colors.primary || "#1d4ed8", color: "#fff", border: "none", borderRadius: 8, cursor: "pointer", fontSize: 14, fontWeight: 800 };
const btnPerigo = { padding: "11px 20px", background: "#b91c1c", color: "#fff", border: "none", borderRadius: 8, cursor: "pointer", fontSize: 14, fontWeight: 800 };
const btnSecundario = { padding: "11px 20px", background: "#fff", color: colors.textPrimary, border: `1px solid ${colors.border}`, borderRadius: 8, cursor: "pointer", fontSize: 14, fontWeight: 700 };
