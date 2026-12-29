"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import PortalShell from "../../../components/PortalShell";
import PageHero    from "../../../components/PageHero";
import { apiFetch } from "../../../services/api";
import { SitesCard, ClientesRSCard, PadronizacaoCard } from "../../../components/RSCadastros";
import { colors } from "../../../lib/theme";

export default function RSConfiguracoes() {
  // ── Importação ───────────────────────────────────────────────────
  const [arquivo, setArquivo] = useState(null);
  const [ano, setAno] = useState(new Date().getFullYear().toString());
  const [importando, setImportando] = useState(false);
  const [resultado, setResultado] = useState(null);
  const [previa, setPrevia] = useState(null); // resultado da análise (simulação) antes de gravar

  // ── Usuários R&S ─────────────────────────────────────────────────
  // 22/09/2026 (pedido do Ramon): o formulário de criação que existia aqui
  // foi retirado — a Gestão de Usuários (/usuarios) já cobre a criação e
  // edição de usuários do R&S, com o mesmo escopo restrito automático
  // (coordenador_rs só vê/mexe em coordenador_rs e gestor_rs), sem os
  // problemas do atalho antigo (não gravava vínculo de cliente/operação e
  // sempre pulava a obrigatoriedade de troca de senha). A lista abaixo
  // continua só como consulta rápida.
  const [usuarios, setUsuarios] = useState([]);
  const [loadingUsers, setLoadingUsers] = useState(true);

  const carregarUsuarios = async () => {
    setLoadingUsers(true);
    try {
      // /usuarios já vem com o escopo do módulo para o coordenador R&S; o filtro
      // abaixo só garante que a consulta rápida mostre apenas perfis R&S.
      const data = await apiFetch("/usuarios");
      setUsuarios((Array.isArray(data) ? data : []).filter((u) => ["coordenador_rs", "gestor_rs"].includes(u.perfil)));
    } catch { setUsuarios([]); }
    finally { setLoadingUsers(false); }
  };

  useEffect(() => { carregarUsuarios(); }, []);

  // ── Importar planilha (20/10/2026: 1º analisa e mostra a prévia, 2º grava) ──
  const enviar = async (simular) => {
    const form = new FormData();
    form.append("arquivo", arquivo);
    return apiFetch(`/rs/importar?ano=${ano}&modo=skip${simular ? "&simular=1" : ""}`, { method: "POST", body: form });
  };

  const handleAnalisar = async () => {
    if (!arquivo) { alert("Selecione um arquivo .xlsx primeiro."); return; }
    setImportando(true); setResultado(null); setPrevia(null);
    try {
      setPrevia(await enviar(true));
    } catch (e) {
      setResultado({ ok: false, error: e.message });
    } finally { setImportando(false); }
  };

  const handleConfirmar = async () => {
    setImportando(true); setResultado(null);
    try {
      const data = await enviar(false);
      setResultado(data); setPrevia(null);
    } catch (e) {
      setResultado({ ok: false, error: e.message });
    } finally { setImportando(false); }
  };

  // 29/12/2026: antes só do ano atual para trás; agora também os 3 próximos anos (planilhas de RPs futuras).
  const anos = Array.from({ length: 9 }, (_, i) => String(new Date().getFullYear() + 3 - i));

  return (
    <PortalShell title="Configurações R&S" subtitle="Importação de histórico e gestão de usuários do módulo">
      <PageHero
        eyebrow="Recrutamento & Seleção"
        title="Configurações"
        subtitle="Cadastre os sites, padronize os nomes, importe o histórico do Google Sheets e consulte os usuários do módulo R&S."
      />

      <div style={{ marginTop: 16, display: "grid", gap: 16 }}>

        <SitesCard />
        <ClientesRSCard />
        <PadronizacaoCard />

        {/* ── Importação de planilha ── */}
        <div style={card}>
          <h2 style={cardTitle}>📥 Importar Histórico (Google Sheets / Excel)</h2>
          <p style={cardDesc}>
            Baixe o Google Sheets como <strong>.xlsx</strong> e importe aqui. O sistema detecta
            automaticamente as abas, normaliza datas e ignora registros já existentes.
          </p>

          <div style={{ display: "flex", gap: 12, alignItems: "flex-end", flexWrap: "wrap", marginBottom: 16 }}>
            <div>
              <label style={labelSt}>Ano de referência</label>
              <select value={ano} onChange={e => setAno(e.target.value)} style={inputSt}>
                {anos.map(a => <option key={a} value={a}>{a}</option>)}
              </select>
              <p style={hint}>Usado para normalizar meses sem ano (ex: "JULHO" → Julho/{ano})</p>
            </div>
            <div style={{ flex: 1, minWidth: 240 }}>
              <label style={labelSt}>Arquivo (.xlsx)</label>
              <input
                type="file"
                accept=".xlsx,.xls"
                onChange={e => setArquivo(e.target.files[0] || null)}
                style={{ ...inputSt, cursor: "pointer" }}
              />
              {arquivo && <p style={{ ...hint, color: colors.success }}>✓ {arquivo.name}</p>}
            </div>
            <button
              onClick={handleAnalisar}
              disabled={importando || !arquivo}
              style={{
                background: importando ? "#f1f5f9" : colors.accent,
                color:      importando ? colors.textMuted : "#fff",
                border: "none", borderRadius: 10, padding: "10px 22px",
                fontWeight: 700, fontSize: 14, cursor: importando ? "not-allowed" : "pointer",
                alignSelf: "flex-start", marginTop: 20,
              }}>
              {importando ? "⏳ Aguarde..." : "🔍 Analisar planilha"}
            </button>
          </div>

          {/* Prévia: nada foi gravado ainda */}
          {previa?.simulacao && (
            <div style={{ borderRadius: 12, border: "1px solid #bfdbfe", background: "#f8fbff", padding: "16px 18px", marginBottom: 14 }}>
              <div style={{ fontWeight: 800, color: colors.textPrimary, marginBottom: 4 }}>Prévia da importação — nada foi gravado ainda</div>
              <div style={{ display: "flex", gap: 24, flexWrap: "wrap", margin: "10px 0 12px" }}>
                {[
                  { v: previa.resumo.total_a_importar, l: "Serão importadas", c: colors.success },
                  { v: previa.resumo.total_duplicadas, l: "Já existem (ignoradas)", c: colors.neutral },
                  { v: previa.resumo.total_invalidas, l: "Linhas inválidas", c: previa.resumo.total_invalidas > 0 ? colors.danger : colors.neutral },
                ].map((x) => (
                  <div key={x.l} style={{ textAlign: "center" }}>
                    <div style={{ fontSize: 26, fontWeight: 900, color: x.c }}>{x.v}</div>
                    <div style={{ fontSize: 11, color: colors.textMuted, textTransform: "uppercase" }}>{x.l}</div>
                  </div>
                ))}
              </div>
              {previa.por_mes?.length > 0 && (
                <p style={{ ...hint, fontSize: 12, color: colors.textSecondary }}>
                  <strong>Por mês:</strong> {previa.por_mes.map((m) => `${m.mes.slice(5)}/${m.mes.slice(0, 4)}: ${m.rps}`).join(" · ")}
                  {" · "}<strong>Setor:</strong> Operacional {previa.por_setor?.OPERACIONAL ?? 0}, Estratégico {previa.por_setor?.["ESTRATÉGICO"] ?? 0}
                </p>
              )}
              {previa.sites_novos?.length > 0 && (
                <p style={{ ...hint, fontSize: 12, color: "#92400e" }}>
                  <strong>Sites novos (serão cadastrados):</strong> {previa.sites_novos.join(", ")}. Se algum for erro de digitação, corrija a planilha antes de importar.
                </p>
              )}
              {previa.produtos_novos?.length > 0 && (
                <p style={{ ...hint, fontSize: 12, color: colors.textSecondary }}>
                  <strong>Produtos novos:</strong> {previa.produtos_novos.slice(0, 15).join(", ")}{previa.produtos_novos.length > 15 ? ` e mais ${previa.produtos_novos.length - 15}` : ""}
                </p>
              )}
              {previa.incoerentes?.total > 0 && (
                <div style={{ ...hint, fontSize: 12, color: "#92400e", background: "#fffbeb", border: "1px solid #fde68a", borderRadius: 8, padding: "8px 12px", margin: "8px 0" }}>
                  <strong>{previa.incoerentes.total} linha(s) com números que não fecham</strong> (enviados para início da Av. Técnica maior que HC'S, ou entregues maior que enviados). Elas serão importadas assim mesmo, mas aparecerão marcadas na lista de RPs para você corrigir. Exemplos:
                  <ul style={{ margin: "6px 0 0 18px", padding: 0 }}>
                    {previa.incoerentes.amostra.map((x, i) => (
                      <li key={i}>{x.mes.slice(5)}/{x.mes.slice(0, 4)} · {x.site} · {x.produto}: HC'S {x.hcs}, enviados Av. Téc. {x.hcs_aprovados}, entregues {x.qtd_entregue}</li>
                    ))}
                  </ul>
                </div>
              )}
              {previa.amostra?.length > 0 && (
                <div style={{ overflowX: "auto", margin: "10px 0" }}>
                  <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12 }}>
                    <thead><tr style={{ background: "#eef2ff" }}>
                      <th style={thSm}>Mês</th><th style={thSm}>Site</th><th style={thSm}>Setor</th><th style={thSm}>Produto</th><th style={thSm}>Cargo</th><th style={thSm}>Status</th>
                    </tr></thead>
                    <tbody>{previa.amostra.map((a, i) => (
                      <tr key={i} style={{ borderBottom: "1px solid #e2e8f0" }}>
                        <td style={{ padding: "6px 14px" }}>{a.mes.slice(5)}/{a.mes.slice(0, 4)}</td><td style={{ padding: "6px 14px" }}>{a.site}</td>
                        <td style={{ padding: "6px 14px" }}>{a.setor === "OPERACIONAL" ? "Oper." : "Estr."}</td><td style={{ padding: "6px 14px" }}>{a.produto}</td>
                        <td style={{ padding: "6px 14px" }}>{a.cargo || "—"}</td><td style={{ padding: "6px 14px" }}>{a.status}</td>
                      </tr>))}</tbody>
                  </table>
                  <p style={hint}>Primeiras {previa.amostra.length} linhas que serão importadas.</p>
                </div>
              )}
              <div style={{ display: "flex", gap: 10, marginTop: 8 }}>
                <button onClick={handleConfirmar} disabled={importando || previa.resumo.total_a_importar === 0}
                  style={{ background: colors.accent, color: "#fff", border: "none", borderRadius: 10, padding: "10px 22px", fontWeight: 700, fontSize: 14,
                           cursor: "pointer", opacity: previa.resumo.total_a_importar === 0 ? 0.5 : 1 }}>
                  {importando ? "⏳ Importando..." : `✓ Confirmar e importar ${previa.resumo.total_a_importar} RP(s)`}
                </button>
                <button onClick={() => setPrevia(null)} disabled={importando}
                  style={{ background: "#fff", color: colors.neutral, border: "1px solid #e2e8f0", borderRadius: 10, padding: "10px 18px", fontWeight: 600, fontSize: 14, cursor: "pointer" }}>
                  Cancelar
                </button>
              </div>
              {previa.resumo.total_a_importar === 0 && <p style={hint}>Nada novo para importar — todas as linhas válidas já existem.</p>}
            </div>
          )}

          {/* Resultado da importação */}
          {resultado && (
            <div style={{
              borderRadius: 12, border: "1px solid #e2e8f0",
              overflow: "hidden", background: "#f8fafc",
            }}>
              {resultado.ok ? (
                <>
                  <div style={{ padding: "14px 18px", borderBottom: "1px solid #e2e8f0",
                                background: "#fff", display: "flex", gap: 24 }}>
                    <div style={{ textAlign: "center" }}>
                      <div style={{ fontSize: 28, fontWeight: 900, color: colors.success }}>{resultado.resumo?.total_importado ?? 0}</div>
                      <div style={{ fontSize: 11, color: colors.textMuted, textTransform: "uppercase" }}>Importados</div>
                    </div>
                    <div style={{ textAlign: "center" }}>
                      <div style={{ fontSize: 28, fontWeight: 900, color: colors.neutral }}>{resultado.resumo?.total_ignorado ?? 0}</div>
                      <div style={{ fontSize: 11, color: colors.textMuted, textTransform: "uppercase" }}>Ignorados</div>
                    </div>
                    {(resultado.resumo?.total_erro ?? 0) > 0 && (
                      <div style={{ textAlign: "center" }}>
                        <div style={{ fontSize: 28, fontWeight: 900, color: colors.danger }}>{resultado.resumo.total_erro}</div>
                        <div style={{ fontSize: 11, color: colors.textMuted, textTransform: "uppercase" }}>Erros</div>
                      </div>
                    )}
                  </div>
                  {resultado.detalhes?.length > 0 && (
                    <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12 }}>
                      <thead>
                        <tr style={{ background: "#f1f5f9" }}>
                          <th style={thSm}>Aba</th>
                          <th style={{ ...thSm, textAlign: "right" }}>Linhas válidas</th>
                          <th style={{ ...thSm, textAlign: "right" }}>Ignorados</th>
                        </tr>
                      </thead>
                      <tbody>
                        {resultado.detalhes.map((d, i) => (
                          <tr key={i} style={{ borderBottom: "1px solid #f1f5f9" }}>
                            <td style={{ padding: "7px 14px", color: colors.textPrimary }}>{d.aba}</td>
                            <td style={{ padding: "7px 14px", textAlign: "right", color: colors.success, fontWeight: 700 }}>{d.validas ?? "—"}</td>
                            <td style={{ padding: "7px 14px", textAlign: "right", color: colors.neutral }}>{d.ignorados ?? "—"}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </>
              ) : (
                <div style={{ padding: 16, color: colors.dangerText, background: colors.dangerLight }}>
                  ⚠ {resultado.error || "Erro na importação"}
                </div>
              )}
            </div>
          )}
        </div>

        {/* ── Gestão de usuários R&S ── */}
        <div style={card}>
          <h2 style={cardTitle}>👥 Usuários do Módulo R&S</h2>
          <p style={cardDesc}>
            Usuários com acesso exclusivo ao módulo R&S — eles <strong>não veem</strong> nenhuma
            funcionalidade de T&D.
          </p>

          {/* 22/09/2026 (pedido do Ramon): formulário de criação retirado —
              criar/editar usuário do R&S agora é só pela Gestão de Usuários,
              que já aplica o mesmo escopo restrito automaticamente. */}
          <div style={{
            background: colors.primaryLight || "#eef2ff", border: `1px solid ${colors.border || "#e2e8f0"}`,
            borderRadius: 12, padding: "16px 20px", marginBottom: 20,
            display: "flex", alignItems: "center", justifyContent: "space-between",
            flexWrap: "wrap", gap: 12,
          }}>
            <p style={{ margin: 0, fontSize: 13, color: colors.textSecondary, lineHeight: 1.5 }}>
              Criar ou editar usuários do R&S agora é feito pela <strong>Gestão de Usuários</strong> —
              já com escopo automático para o módulo.
            </p>
            <Link
              href="/usuarios"
              style={{
                background: colors.accent, color: "#fff", textDecoration: "none",
                borderRadius: 8, padding: "9px 20px", fontWeight: 700, fontSize: 13,
                whiteSpace: "nowrap",
              }}
            >
              Ir para Gestão de Usuários →
            </Link>
          </div>

          {/* Lista de usuários existentes */}
          {loadingUsers ? (
            <p style={{ color: colors.textMuted, fontSize: 13 }}>Carregando usuários...</p>
          ) : usuarios.length === 0 ? (
            <p style={{ color: colors.textMuted, fontSize: 13 }}>Nenhum usuário R&S cadastrado ainda.</p>
          ) : (
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
              <thead>
                <tr style={{ background: "#f8fafc" }}>
                  <th style={thSm}>Nome</th>
                  <th style={thSm}>E-mail</th>
                  <th style={thSm}>Perfil</th>
                  <th style={{ ...thSm, textAlign: "center" }}>Ativo</th>
                </tr>
              </thead>
              <tbody>
                {usuarios.map(u => (
                  <tr key={u.id} style={{ borderBottom: "1px solid #f1f5f9" }}>
                    <td style={{ padding: "9px 14px", fontWeight: 600, color: colors.textPrimary }}>{u.nome}</td>
                    <td style={{ padding: "9px 14px", color: colors.textSecondary }}>{u.email}</td>
                    <td style={{ padding: "9px 14px" }}>
                      <span style={{
                        background: u.perfil==="coordenador_rs" ? "#dbeafe" : "#f3f4f6",
                        color:      u.perfil==="coordenador_rs" ? "#1e40af" : colors.neutral,
                        borderRadius: 999, padding: "3px 10px", fontSize: 11, fontWeight: 700,
                      }}>
                        {u.perfil === "coordenador_rs" ? "Coordenador R&S" : "Gestor R&S"}
                      </span>
                    </td>
                    <td style={{ padding: "9px 14px", textAlign: "center" }}>
                      <span style={{ color: u.ativo ? colors.success : colors.danger, fontWeight: 700 }}>
                        {u.ativo ? "✓" : "✗"}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </PortalShell>
  );
}

// ── Estilos ────────────────────────────────────────────────────────
const card = {
  background: "#fff", border: "1px solid #e2e8f0", borderRadius: 16,
  padding: "24px 26px", boxShadow: "0 4px 12px rgba(15,23,42,0.04)",
};
const cardTitle = {
  margin: "0 0 6px", fontSize: 17, fontWeight: 800, color: colors.textPrimary,
};
const cardDesc = {
  margin: "0 0 18px", fontSize: 13, color: colors.textSecondary, lineHeight: 1.5,
};
const labelSt = {
  display: "block", fontSize: 11, fontWeight: 700, color: colors.textMuted,
  textTransform: "uppercase", letterSpacing: ".04em", marginBottom: 5,
};
const inputSt = {
  width: "100%", background: "#fff", border: "1px solid #e2e8f0",
  borderRadius: 8, color: colors.textPrimary, padding: "8px 11px",
  fontSize: 13, outline: "none", boxSizing: "border-box", fontFamily: "inherit",
};
const hint = {
  margin: "4px 0 0", fontSize: 11, color: colors.textMuted,
};
const thSm = {
  padding: "8px 14px", fontSize: 10, fontWeight: 700, color: colors.textMuted,
  textTransform: "uppercase", letterSpacing: ".04em",
  borderBottom: "1px solid #e2e8f0", textAlign: "left",
};
