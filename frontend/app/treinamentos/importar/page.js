"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import PortalShell from "../../../components/PortalShell";
import PageHero from "../../../components/PageHero";
import { apiFetch, apiDownload, getStoredUser, hasSomeRole } from "../../../services/api";
import { colors, radius } from "../../../lib/theme";

// Importar turmas em lote (02/12/2026) — mesmo desenho da importação de participantes:
// baixa o modelo, "Conferir antes" (não grava nada) e só então "Importar". Só coordenação.

const SITUACAO = {
  pronta: { rotulo: "Pronta", bg: "#dcfce7", cor: "#166534" },
  repetida: { rotulo: "Já existe", bg: "#fef3c7", cor: "#92400e" },
  erro: { rotulo: "Com erro", bg: "#fee2e2", cor: "#991b1b" },
};

const dataBR = (iso) => (iso ? iso.split("-").reverse().join("/") : "—");

export default function ImportarTurmasPage() {
  const router = useRouter();
  const [arquivo, setArquivo] = useState(null);
  const [baixando, setBaixando] = useState(false);
  const [conferindo, setConferindo] = useState(false);
  const [importando, setImportando] = useState(false);
  const [previa, setPrevia] = useState(null);       // resposta do "Conferir antes"
  const [resultado, setResultado] = useState(null); // resposta do "Importar"
  const [erro, setErro] = useState("");
  const [soProblemas, setSoProblemas] = useState(false);

  useEffect(() => {
    if (!hasSomeRole(getStoredUser(), ["coordenador", "super_admin"])) router.replace("/treinamentos");
  }, [router]);

  async function baixarModelo() {
    try {
      setBaixando(true); setErro("");
      await apiDownload("/treinamentos/modelo-importacao-turmas", "modelo_importacao_turmas.xlsx");
    } catch (e) {
      setErro(e.message || "Não foi possível baixar o modelo.");
    } finally {
      setBaixando(false);
    }
  }

  function escolherArquivo(e) {
    setArquivo(e.target.files?.[0] || null);
    setPrevia(null); setResultado(null); setErro("");
  }

  async function enviar(simular) {
    if (!arquivo) { setErro("Escolha a planilha primeiro."); return null; }
    const fd = new FormData();
    fd.append("arquivo", arquivo);
    if (simular) fd.append("simular", "1");
    return apiFetch("/treinamentos/importar-turmas", { method: "POST", body: fd });
  }

  async function conferir() {
    try {
      setConferindo(true); setErro(""); setResultado(null);
      setPrevia(await enviar(true));
    } catch (e) {
      setPrevia(null);
      setErro(e.message || "Não consegui conferir a planilha.");
    } finally {
      setConferindo(false);
    }
  }

  async function importar() {
    try {
      setImportando(true); setErro("");
      const r = await enviar(false);
      setResultado(r);
      setPrevia(null);
    } catch (e) {
      setErro(e.message || "Não foi possível importar as turmas.");
    } finally {
      setImportando(false);
    }
  }

  const linhasVisiveis = useMemo(() => {
    const todas = previa?.linhas || resultado?.linhas || [];
    return soProblemas ? todas.filter((l) => l.situacao !== "pronta" || l.avisos.length) : todas;
  }, [previa, resultado, soProblemas]);

  const base = previa || resultado;

  return (
    <PortalShell>
      <div style={pagina}>
        <PageHero
          title="Importar turmas"
          subtitle="Cadastre várias turmas de uma vez, por planilha. Cada linha passa pelas mesmas regras da tela Nova turma"
          icon="📥"
          actions={<button style={btnHero} onClick={() => router.push("/treinamentos")}>← Voltar às turmas</button>}
        />

        {erro && <div style={alertaErro}>{erro}</div>}

        <div style={secao}>
          <div style={titulo}>1. Baixe o modelo</div>
          <p style={texto}>
            O modelo já vem com listas suspensas de clientes, instrutores, salas e subtipos deste ambiente, e uma aba de instruções.
            Preencha uma linha por turma (apague as linhas de exemplo).
          </p>
          <button style={btnSecundario} onClick={baixarModelo} disabled={baixando}>{baixando ? "Gerando…" : "⬇ Baixar modelo (.xlsx)"}</button>
        </div>

        <div style={secao}>
          <div style={titulo}>2. Envie a planilha e confira antes</div>
          <p style={texto}>A conferência lê tudo e mostra, linha a linha, o que será criado e o que está com problema. Nada é gravado ainda.</p>
          <div style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
            <input type="file" accept=".xlsx,.xls" onChange={escolherArquivo} />
            <button style={btnPrimario} onClick={conferir} disabled={!arquivo || conferindo || importando}>{conferindo ? "Conferindo…" : "Conferir antes"}</button>
          </div>
        </div>

        {base && (
          <div style={secao}>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", marginBottom: 12 }}>
              <span style={{ ...pill, background: "#e0e7ff", color: "#3730a3" }}>{base.total} linha(s) lidas</span>
              <span style={{ ...pill, background: SITUACAO.pronta.bg, color: SITUACAO.pronta.cor }}>{base.prontas} pronta(s)</span>
              {base.repetidas > 0 && <span style={{ ...pill, background: SITUACAO.repetida.bg, color: SITUACAO.repetida.cor }}>{base.repetidas} já existe(m)</span>}
              {base.com_erro > 0 && <span style={{ ...pill, background: SITUACAO.erro.bg, color: SITUACAO.erro.cor }}>{base.com_erro} com erro</span>}
              <label style={{ marginLeft: "auto", fontSize: 13, color: colors.textSecondary, cursor: "pointer" }}>
                <input type="checkbox" checked={soProblemas} onChange={(e) => setSoProblemas(e.target.checked)} /> Mostrar só avisos e erros
              </label>
            </div>
            {base.colunas_ignoradas?.length > 0 && (
              <div style={{ ...alertaAviso, marginBottom: 12 }}>
                Colunas que não reconheci e foram ignoradas: {base.colunas_ignoradas.join(", ")}.
              </div>
            )}

            <div style={{ overflowX: "auto" }}>
              <table style={tabela}>
                <thead>
                  <tr>
                    <th style={th}>Linha</th><th style={th}>Situação</th><th style={th}>Turma</th><th style={th}>Cliente</th>
                    <th style={th}>Instrutor</th><th style={th}>Período</th><th style={th}>Modalidade</th><th style={th}>O que fazer</th>
                  </tr>
                </thead>
                <tbody>
                  {linhasVisiveis.map((l) => {
                    const s = SITUACAO[l.situacao];
                    return (
                      <tr key={l.numero} style={{ background: l.situacao === "erro" ? "#fff7f7" : undefined }}>
                        <td style={td}>{l.numero}</td>
                        <td style={td}><span style={{ ...pill, background: s.bg, color: s.cor }}>{s.rotulo}</span></td>
                        <td style={{ ...td, fontWeight: 700 }}>{l.resumo.tema || "—"}</td>
                        <td style={td}>{l.resumo.cliente || "—"}</td>
                        <td style={td}>{l.resumo.instrutor || "—"}{l.resumo.adicionais?.length ? ` + ${l.resumo.adicionais.join(", ")}` : ""}</td>
                        <td style={td}>{dataBR(l.resumo.data_inicio)} a {dataBR(l.resumo.data_fim)}</td>
                        <td style={td}>{l.resumo.modalidade === "online" ? "Online" : l.resumo.modalidade === "presencial" ? "Presencial" : "—"}</td>
                        <td style={td}>
                          {l.erros.map((m, i) => <div key={`e${i}`} style={{ color: "#991b1b" }}>✖ {m}</div>)}
                          {l.avisos.map((m, i) => <div key={`a${i}`} style={{ color: "#92400e" }}>⚠ {m}</div>)}
                          {!l.erros.length && !l.avisos.length && <span style={{ color: "#166534" }}>Tudo certo</span>}
                        </td>
                      </tr>
                    );
                  })}
                  {!linhasVisiveis.length && <tr><td style={td} colSpan={8}>Nada para mostrar com este filtro.</td></tr>}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {previa && (
          <div style={secao}>
            <div style={titulo}>3. Importar</div>
            {previa.prontas > 0 ? (
              <>
                <p style={texto}>
                  Vou criar <strong>{previa.prontas}</strong> turma(s).
                  {previa.com_erro + previa.repetidas > 0 && ` As ${previa.com_erro + previa.repetidas} linha(s) com erro ou já existentes ficam de fora; corrija a planilha e importe de novo só com elas, se quiser.`}
                  {" "}O cronograma de aulas de cada turma é gerado como numa turma criada pela tela.
                </p>
                <button style={btnPrimario} onClick={importar} disabled={importando}>{importando ? "Importando…" : `Importar ${previa.prontas} turma(s)`}</button>
              </>
            ) : (
              <p style={texto}>Não há nenhuma linha pronta para importar. Corrija os erros acima e envie a planilha de novo.</p>
            )}
          </div>
        )}

        {resultado && (
          <div style={secao}>
            <div style={alertaOk}>
              Pronto: {resultado.criadas.length} turma(s) criada(s).
              {resultado.falhas?.length > 0 && ` ${resultado.falhas.length} não foi possível gravar.`}
              {resultado.com_erro + resultado.repetidas > 0 && ` ${resultado.com_erro + resultado.repetidas} linha(s) ficaram de fora (erro ou já existiam).`}
            </div>
            {resultado.criadas.map((c) => (
              <div key={c.id} style={linhaItem}>
                <span>Linha {c.numero}: <strong>{c.tema}</strong> — {c.cliente}</span>
                <a href={`/turma/${c.id}`} style={{ color: colors.primary || "#1d4ed8", fontWeight: 700 }}>Abrir turma →</a>
              </div>
            ))}
            {resultado.falhas?.map((f) => (
              <div key={f.numero} style={{ ...linhaItem, color: "#991b1b" }}>Linha {f.numero}: {f.tema} — {f.mensagem}</div>
            ))}
            <div style={{ marginTop: 14 }}>
              <button style={btnPrimario} onClick={() => router.push("/treinamentos")}>Ver as turmas</button>
            </div>
          </div>
        )}
      </div>
    </PortalShell>
  );
}

const pagina = { padding: "28px 32px", maxWidth: 1200, margin: "0 auto" };
const btnHero = { padding: "10px 16px", background: "rgba(255,255,255,0.12)", color: "#fff", border: "1px solid rgba(255,255,255,0.25)", borderRadius: 8, cursor: "pointer", fontSize: 13, fontWeight: 700, whiteSpace: "nowrap" };
const alertaErro = { background: colors.dangerLight, color: colors.dangerText, border: "1px solid #fecaca", borderRadius: 10, padding: "12px 16px", margin: "16px 0", fontSize: 13.5 };
const alertaOk = { background: colors.successLight, color: colors.successText, border: "1px solid #bbf7d0", borderRadius: 10, padding: "12px 16px", marginBottom: 12, fontSize: 13.5 };
const alertaAviso = { background: colors.warningLight, color: colors.warningText, borderRadius: 10, padding: "10px 14px", fontSize: 13 };
const secao = { background: "#fff", borderRadius: 14, padding: 20, margin: "14px 0", boxShadow: "0 1px 4px rgba(0,0,0,.06)", border: "1px solid #f3f4f6" };
const titulo = { fontWeight: 800, fontSize: 15, color: colors.textPrimary, marginBottom: 6 };
const texto = { color: colors.textSecondary, fontSize: 13.5, margin: "0 0 12px" };
const pill = { fontSize: 12, fontWeight: 800, padding: "4px 10px", borderRadius: radius.pill, whiteSpace: "nowrap" };
const btnPrimario = { padding: "11px 20px", background: colors.primary || "#1d4ed8", color: "#fff", border: "none", borderRadius: 8, cursor: "pointer", fontSize: 14, fontWeight: 800 };
const btnSecundario = { padding: "11px 20px", background: "#fff", color: colors.textPrimary, border: `1px solid ${colors.border}`, borderRadius: 8, cursor: "pointer", fontSize: 14, fontWeight: 700 };
const tabela = { width: "100%", borderCollapse: "collapse", fontSize: 13 };
const th = { textAlign: "left", padding: "8px 10px", borderBottom: "2px solid #e5e7eb", color: colors.textSecondary, fontSize: 12, whiteSpace: "nowrap" };
const td = { padding: "8px 10px", borderBottom: "1px solid #f3f4f6", verticalAlign: "top" };
const linhaItem = { display: "flex", justifyContent: "space-between", gap: 12, padding: "8px 4px", borderTop: "1px solid #f3f4f6", fontSize: 13.5 };
