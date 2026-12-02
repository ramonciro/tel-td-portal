"use client";

import SinoAvisos from "./SinoAvisos";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { clearSession, getStoredUser, hasSomeRole } from "../services/api";
import NavIcon from "./icons";
import { colors } from "../lib/theme";

// Ícones trocados de emoji para o conjunto de linha em icons.js — mesmo
// peso/estilo em todo o menu, sem depender de como cada sistema operacional
// desenha emoji (ver icons.js para o motivo completo).
const menuItems = [
  // Sprint 4: Super Admin — menu exclusivo
  { href: "/admin",         label: "Painel Super Admin",     icon: "settings", roles: ["super_admin"] },
  // Menu operacional
  { href: "/inicio",        label: "Início",                 icon: "home", roles: ["coordenador", "supervisor", "instrutor", "treinando"] },
  // Pacote Superintendente (24/09/2026): backend já liberava o Dashboard
  // cross-tenant pra ela, mas o `roles` daqui (que também é o controle de
  // ACESSO de verdade — currentAllowed, mais abaixo) nunca tinha sido
  // atualizado. Sem isso, ela caía direto em "Acesso restrito" ao tentar
  // abrir /dashboard, mesmo com a API já pronta.
  { href: "/dashboard",     label: "Dashboard",              icon: "chart", roles: ["coordenador", "supervisor", "superintendente"] },
  // Radar preventivo (26/10/2026): prontidão das turmas que vão começar e risco de certificação das que estão em andamento. Espelha /api/preventivo.
  { href: "/radar",         label: "Radar",                  icon: "compass", roles: ["coordenador", "assistente_treinamento", "supervisor", "superintendente", "instrutor"] },
  { href: "/necessidades",  label: "Necessidades",           icon: "target", roles: ["coordenador", "supervisor", "superintendente"] },
  // Ajuste pós-entrega do Pacote Salas (15/09/2026): o backend já liberava
  // Treinamentos e Presenças (Gestão de Turmas) para o perfil Assistente de
  // Treinamento desde a Fase 1 (decisão 12 — acesso cross-tenant nessas duas
  // telas), mas o menu nunca tinha sido atualizado porque não existia como
  // criar um usuário com esse perfil. Sem isso, o usuário Assistente
  // logaria e veria o menu lateral vazio, mesmo com acesso de API completo.
  { href: "/treinamentos",  label: "Treinamentos",           icon: "cap", roles: ["coordenador", "supervisor", "instrutor", "assistente_treinamento", "analista_conteudo"] },
  // Pacote Superintendente (24/09/2026): mesma correção do Dashboard acima —
  // "Gestão de Turmas" é uma das 4 telas cross-tenant dela (backend já
  // pronto em presencaResumoController.js), faltava só liberar aqui.
  { href: "/presencas",     label: "Gestão de Turmas",       icon: "folder", roles: ["coordenador", "supervisor", "instrutor", "assistente_treinamento", "analista_conteudo", "superintendente"] },
  // Ajuste pós-entrega do Pacote Salas (15/09/2026), pedido do Ramon: o
  // perfil Assistente de Treinamento também precisa ver Salas e Reembolso de
  // Transporte no próprio menu — sem isso, ela só alcançava essas telas
  // sabendo a URL de cor. Restrito só a ela por enquanto (Coordenador e os
  // demais perfis continuam sem essas duas no menu — mesma decisão "definir
  // no final" que Ramon já tinha adiado; ele já acessa ambas por URL direta).
  //
  // Reaplicado 15/09/2026 (auditoria — a separação abaixo tinha se perdido
  // numa entrega anterior, deixando `roles` fazer as duas coisas ao mesmo
  // tempo: quem decide o que aparece no MENU e quem decide o que a própria
  // tela deixa abrir por URL direta — currentAllowed, mais abaixo). Como as
  // duas telas são liberadas pro Coordenador também no backend
  // (authorizeRoles("coordenador", "assistente_treinamento") em
  // /api/salas e /api/reembolso-transporte, ver index.js), usar só `roles`
  // com um único perfil bloqueava o Coordenador de abrir a URL direta —
  // contrariando o próprio comentário acima ("ele já acessa ambas por URL
  // direta"). `roles` volta a ser o controle de ACESSO de verdade (o mesmo
  // conjunto liberado no backend); `menuRoles`, quando presente, é só quem
  // vê o item no menu lateral — nunca mexe em currentAllowed.
  { href: "/salas",         label: "Salas",                  icon: "building", roles: ["coordenador", "assistente_treinamento"], menuRoles: ["coordenador", "assistente_treinamento"] },
  { href: "/reembolso-transporte", label: "Reembolso de Transporte", icon: "bus", roles: ["coordenador", "assistente_treinamento"], menuRoles: ["assistente_treinamento"] },
  { href: "/minhas-turmas", label: "Minhas Turmas",          icon: "backpack", roles: ["instrutor", "treinando"] },
  { href: "/meu-desempenho", label: "Meu Desempenho",        icon: "trending", roles: ["instrutor"] },
  // Célula baby (16/10/2026): acompanhamento da curva de aprendizagem dos
  // aprovados na Avaliação Técnica, feito pelo instrutor. Mesmo conjunto liberado
  // no backend (/api/celulas-baby); o instrutor só vê as próprias turmas.
  // Rotina do instrutor (16/10/2026): atividades do instrutor que somam na CH
  // (as das turmas ficam na aba Rotina de cada turma; aqui, as avulsas e o total do mês)
  // e catálogo/modelos mantidos pela coordenação. Espelha /api/rotina.
  { href: "/minhas-atividades", label: "Minhas atividades",  icon: "clock", roles: ["instrutor", "coordenador", "assistente_treinamento"] },
  { href: "/rotina-catalogo",   label: "Catálogo da rotina", icon: "settings", roles: ["coordenador", "assistente_treinamento"] },
  // Painel de aderência da rotina (Fase 3): leitura para a gestão; o instrutor vê a aderência dele em Meu Desempenho.
  { href: "/rotina-aderencia",  label: "Aderência da rotina", icon: "chart", roles: ["coordenador", "assistente_treinamento", "supervisor", "superintendente"] },
  // Produção de conteúdo (22/10/2026): pedidos de material dos analistas de conteúdo.
  // Analista vê tudo e edita só os próprios (checado na API); superintendente só lê.
  { href: "/conteudo",      label: "Produção de conteúdo",   icon: "folder", roles: ["coordenador", "supervisor", "assistente_treinamento", "analista_conteudo", "superintendente"] },
  { href: "/celulas-baby",  label: "Células baby",           icon: "trending", roles: ["coordenador", "assistente_treinamento", "instrutor", "supervisor", "superintendente"] },
  { href: "/certificados",  label: "Certificados",           icon: "award", roles: ["coordenador", "supervisor", "instrutor", "treinando"] },
  { href: "/indicadores",  label: "Indicadores",             icon: "trending", roles: ["coordenador", "supervisor", "superintendente"] },
  { href: "/fechamento-mensal", label: "Fechamento mensal",  icon: "chart", roles: ["coordenador", "supervisor", "superintendente"] },
  { href: "/capacidade",   label: "CH por Instrutor",        icon: "clock", roles: ["coordenador", "supervisor", "superintendente"] },
  // Comprovação MPT (Pacote 2, 04/11/2026): leitura agregada, sem nomes, para quem acompanha; o detalhe por pessoa fica no Mapa de Desenvolvimento (Metodologia).
  { href: "/comprovacao-mpt", label: "Comprovação MPT",      icon: "shield", roles: ["coordenador", "supervisor", "superintendente"] },
  { href: "/biblioteca",    label: "Biblioteca",             icon: "book", roles: ["coordenador", "supervisor", "instrutor", "treinando"] },
  { href: "/clientes",      label: "Clientes",               icon: "building", roles: ["coordenador", "supervisor"] },
  // Fase 1 (padronização de gestão de usuários, 22/09/2026): coordenador_rs
  // e metodologia também acessam esta tela agora, mas só enxergam/mexem nos
  // usuários do próprio módulo — o recorte é feito no backend (ver
  // lib/perfilScope.js em /api/usuarios), não aqui. Antes, coordenador_rs
  // só tinha o atalho isolado em RS → Configurações; metodologia não tinha
  // nenhuma forma de ajustar usuário nenhum.
  // Localizar pessoa (02/12/2026): acha quem bloqueia a inclusão em turma (matrícula/CPF de outra pessoa).
  // `roles` segue o que o perfil 360 (/pessoas/:id) já libera; o menu só aparece para a coordenação.
  { href: "/pessoas",       label: "Localizar pessoa",       icon: "users", roles: ["coordenador", "supervisor", "instrutor", "assistente_treinamento", "superintendente", "metodologia", "coordenador_rs"], menuRoles: ["coordenador", "assistente_treinamento"] },
  { href: "/usuarios",      label: "Gestão de Usuários",     icon: "users", roles: ["coordenador", "supervisor", "coordenador_rs", "metodologia", "coordenador_nusp", "coordenador_rh"] },
  { href: "/auditoria",     label: "Auditoria",              icon: "shield", roles: ["coordenador", "superintendente"] },
  // Módulo R&S — Recrutamento & Seleção
  { href: "/rs",           label: "Dashboard R&S",       icon: "chart", roles: ["coordenador_rs", "gestor_rs"] },
  { href: "/rs/rps",       label: "Requisições",          icon: "users", roles: ["coordenador_rs", "gestor_rs"] },
  { href: "/rs/relatorio",      label: "Relatório Mensal",  icon: "trending", roles: ["coordenador_rs", "gestor_rs"] },
  { href: "/rs/configuracoes", label: "Configurações R&S", icon: "settings", roles: ["coordenador_rs"] },
  // Módulo Núcleo de Saúde Psicossocial (NUSPSI, 06/11/2026) — módulo independente, mesmo padrão
  // do R&S: perfis próprios (coordenador_nusp, analista_nusp, gestor_nusp), sem acesso ao T&D.
  // O gestor (diretoria/superintendência) só lê o agregado; participantes nominais nunca chegam a ele (API).
  { href: "/nusp",            label: "Painel do Núcleo",      icon: "chart",    roles: ["coordenador_nusp", "analista_nusp", "gestor_nusp"] },
  { href: "/nusp/atividades", label: "Atividades",            icon: "clock", roles: ["coordenador_nusp", "analista_nusp", "gestor_nusp"] },
  { href: "/nusp/acolhimentos", label: "Acolhimentos",       icon: "users",    roles: ["coordenador_nusp", "analista_nusp"] },
  { href: "/nusp/pesquisa",     label: "Pesquisa de riscos",    icon: "trending", roles: ["coordenador_nusp", "analista_nusp", "gestor_nusp"] },
  { href: "/nusp/fale-comigo",   label: "Fale Comigo",           icon: "mail",     roles: ["coordenador_nusp", "analista_nusp", "gestor_nusp"] },
  { href: "/nusp/planos",     label: "Planos de ação",        icon: "target",   roles: ["coordenador_nusp", "analista_nusp", "gestor_nusp"] },
  { href: "/nusp/materiais",  label: "Materiais",             icon: "folder",   roles: ["coordenador_nusp", "analista_nusp", "gestor_nusp"] },
  { href: "/nusp/relatorio-mensal", label: "Relatório mensal",  icon: "file",     roles: ["coordenador_nusp", "analista_nusp", "gestor_nusp"] },
  { href: "/nusp/configuracoes", label: "Cadastros e importação", icon: "settings", roles: ["coordenador_nusp"] },
  // Módulo RH (12/11/2026) — módulo independente, mesmo padrão do Núcleo: perfis próprios (coordenador_rh,
  // analista_rh, gestor_rh), sem acesso ao T&D, ao R&S nem ao Núcleo. O gestor só lê (sem recorte por coordenação).
  { href: "/rh",                label: "Painel do RH",          icon: "chart",    roles: ["coordenador_rh", "analista_rh", "gestor_rh"] },
  { href: "/rh/clima",          label: "Pesquisas de clima",    icon: "trending", roles: ["coordenador_rh", "analista_rh", "gestor_rh"] },
  { href: "/rh/clima/resultado", label: "Resultado do ciclo",   icon: "target",   roles: ["coordenador_rh", "analista_rh", "gestor_rh"] },
  { href: "/rh/clima/recortes", label: "Recortes",              icon: "compass",  roles: ["coordenador_rh", "analista_rh", "gestor_rh"] },
  { href: "/rh/clima/comparativo", label: "Comparar pesquisas", icon: "trending", roles: ["coordenador_rh", "analista_rh", "gestor_rh"] },
  { href: "/rh/relatorios",     label: "Relatórios",            icon: "file",     roles: ["coordenador_rh", "analista_rh", "gestor_rh"] },
  { href: "/rh/planos",         label: "Planos de ação",        icon: "target",   roles: ["coordenador_rh", "analista_rh", "gestor_rh"] },
  { href: "/rh/apresentacao",   label: "Apresentação",          icon: "file",     roles: ["coordenador_rh", "analista_rh", "gestor_rh"] },
  // Projeto Canguru (12/11/2026): acompanhamento dos novatos até os 90 dias. O gestor só abre o resultado agregado.
  { href: "/rh/canguru",          label: "Canguru · Acompanhamento", icon: "users",    roles: ["coordenador_rh", "analista_rh"] },
  { href: "/rh/canguru/atencao",  label: "Canguru · Pontos de atenção", icon: "shield", roles: ["coordenador_rh", "analista_rh"] },
  { href: "/rh/canguru/resultado", label: "Canguru · Resultado",    icon: "award",    roles: ["coordenador_rh", "analista_rh", "gestor_rh"] },
  { href: "/rh/canguru/comparativo", label: "Canguru · Comparar períodos", icon: "trending", roles: ["coordenador_rh", "analista_rh", "gestor_rh"] },
  { href: "/rh/canguru/importar", label: "Canguru · Importar avaliações", icon: "folder", roles: ["coordenador_rh", "analista_rh"] },
  { href: "/rh/turnover",       label: "Turnover",              icon: "trending", roles: ["coordenador_rh", "analista_rh", "gestor_rh"] },
  { href: "/rh/desligamento",   label: "Pesquisa de desligamento", icon: "file",  roles: ["coordenador_rh", "analista_rh", "gestor_rh"] },
  { href: "/rh/onboarding",     label: "Onboarding",            icon: "users",    roles: ["coordenador_rh", "analista_rh", "gestor_rh"] },
  { href: "/rh/configuracoes",  label: "Cadastros",             icon: "settings", roles: ["coordenador_rh"] },
  // Acesso do cliente (13/11/2026): perfil cliente_rh, só leitura das pesquisas que o coordenador liberou para o cliente dele.
  { href: "/rh/cliente",        label: "Minhas pesquisas",      icon: "chart",    roles: ["cliente_rh"] },
  { href: "/rh/cliente/comparativo", label: "Comparar pesquisas", icon: "trending", roles: ["cliente_rh"] },
  { href: "/rh/cliente/canguru", label: "Projeto Canguru",      icon: "users",    roles: ["cliente_rh"] },
  { href: "/rh/cliente/apresentacao", label: "Apresentação",    icon: "file",     roles: ["cliente_rh"] },
  // Módulo Metodologia e Desenvolvimento (16/09/2026) — Mapa de
  // Desenvolvimento e Trilhas fundidos num módulo à parte, fora do escopo de
  // Treinamento, com perfil dedicado ("metodologia"), mesmo padrão do R&S
  // acima. Coordenador/supervisor/instrutor/treinando perderam o acesso —
  // módulo é só para o time de Metodologia e Desenvolvimento.
  { href: "/mapa-desenvolvimento", label: "Mapa de Desenvolvimento", icon: "map", roles: ["metodologia"] },
  { href: "/trilhas",       label: "Trilhas",                icon: "compass", roles: ["metodologia"] },
  // KPIs + Tripulação (20/09/2026) — framework de indicadores do Ambiente
  // Metodologia (claude/framework-kpis-metodologia-2026-09-20.md): adesão ao
  // cronograma, cobertura por cliente e coaching individual, mais a
  // listagem única de todo mundo acompanhado (jornada e/ou coaching).
  { href: "/kpis-desenvolvimento", label: "KPIs",      icon: "trending", roles: ["metodologia"] },
  { href: "/tripulacao",           label: "Tripulação", icon: "users",    roles: ["metodologia"] },
  // Oficina de Talentos (13/10/2026) — oficina de formação de líderes, com
  // link público de inscrição por matrícula + CPF. Só Metodologia.
  { href: "/oficina-talentos",     label: "Oficina de Talentos", icon: "award", roles: ["metodologia"] },
];
// Removidos do menu (agora vivem dentro da Turma, nas abas Avaliações/NPS,
// ou como drill-down no Dashboard — ver frontend/components/TurmaTabs.js):
// Frequência Individual, Avaliações, Responder Avaliação,
// Resultados das Avaliações, NPS, Responder NPS.
// As páginas em si continuam existindo (/avaliacoes segue como biblioteca de
// provas, /responder-avaliacao e /responder-nps continuam sendo os links
// que a aba da turma usa) — só saíram da navegação principal.

// Rotas que NÃO aparecem no menu lateral mas existem e abrem dentro do shell
// (detalhe de turma, perfil 360, telas de resposta de avaliação etc.). Auditoria
// de 14/10/2026: antes, qualquer rota fora do menu caía em
// `if (!currentItem) return true` — ou seja, liberada para todo mundo no front
// (a API continuava protegendo os dados, mas a tela abria). Agora o shell nega
// por padrão: rota que não estiver no menu NEM nesta lista fica em "Acesso
// restrito". `roles: null` = qualquer perfil logado. Ao criar uma página nova,
// cadastre-a no menu ou aqui — os perfis devem espelhar o que o backend libera.
// Marcador de versão (21/10/2026): ajuda a conferir se o deploy já chegou. O código do
// commit vem do Vercel no build (next.config.js); localmente aparece "local".
// Mostra só a data do build; o código do commit entra quando existe (deploy na Vercel).
// Sem commit (build local), não exibe "dev".
const VERSAO_PORTAL = (() => {
  const data = process.env.NEXT_PUBLIC_BUILD_DATA || "";
  const commit = process.env.NEXT_PUBLIC_BUILD_COMMIT || "";
  const commitValido = commit && commit !== "dev" ? commit : "";
  return [data, commitValido].filter(Boolean).join(" · ");
})();
const versaoStyle = { marginTop: 10, fontSize: 10.5, color: "rgba(255,255,255,.45)", textAlign: "center", letterSpacing: ".03em" };

const ROTAS_FORA_DO_MENU = [
  { href: "/alterar-senha", roles: null },
  { href: "/primeiro-acesso", roles: null },
  { href: "/turma", roles: ["coordenador", "supervisor", "instrutor", "treinando", "assistente_treinamento", "analista_conteudo", "superintendente"] },
  { href: "/presenca-turma", roles: ["coordenador", "supervisor", "instrutor", "treinando", "assistente_treinamento", "analista_conteudo", "superintendente"] },
  { href: "/nps", roles: ["coordenador", "supervisor", "instrutor", "treinando"] },
  { href: "/responder-nps", roles: ["coordenador", "supervisor", "instrutor", "treinando"] },
  { href: "/responder-avaliacao", roles: ["coordenador", "supervisor", "instrutor", "treinando"] },
  { href: "/evolucao-colaborador", roles: ["coordenador", "supervisor", "instrutor", "treinando"] },
  { href: "/frequencia-individual", roles: ["coordenador", "supervisor", "instrutor", "treinando", "superintendente"] },
  { href: "/resultados-avaliacoes", roles: ["coordenador", "assistente_treinamento"] },
  { href: "/subtipos", roles: ["coordenador", "assistente_treinamento", "metodologia"] },
  { href: "/usuarios/acessos", roles: ["coordenador", "supervisor", "assistente_treinamento"] },
  { href: "/apresentacao/sebrae", roles: ["coordenador", "superintendente"] },
];

function isRouteActive(pathname, href) {
  if (!pathname) return false;
  if (pathname === href) return true;
  return pathname.startsWith(`${href}/`);
}

// Fase "arquitetura multi-ambiente" (10/09/2026, parte 2): a marca da
// empresa (cor, logo) que o login já carrega em `user.empresa` agora é
// aplicada aqui também — antes só a tela de login mudava de cara por
// empresa; o menu/cabeçalho do resto do portal continuavam sempre com a
// identidade padrão do Portal T&D. Empresas sem cor/logo próprios cadastrados
// (ou o super_admin, que não pertence a uma empresa) continuam vendo
// exatamente a mesma marca padrão de sempre — nada muda pra quem não tem
// branding configurado.
const LOGO_PADRAO = "/logo-td.png";
// Módulo do Núcleo de Saúde Psicossocial: marca própria (provisoriamente a do Diver+ Tel, até chegar a do Núcleo).
const LOGO_NUCLEO = "/logo-nucleo.png";
const LOGO_RH = "/logo-rh.png";
const PERFIS_RH = ["coordenador_rh", "analista_rh", "gestor_rh", "cliente_rh"];

function hexParaRgba(hex, alpha) {
  const limpo = String(hex || "").replace("#", "");
  const valido = /^[0-9a-fA-F]{6}$/.test(limpo);
  if (!valido) return `rgba(217,119,6,${alpha})`; // fallback: sombra do accent padrão
  const r = parseInt(limpo.slice(0, 2), 16);
  const g = parseInt(limpo.slice(2, 4), 16);
  const b = parseInt(limpo.slice(4, 6), 16);
  return `rgba(${r},${g},${b},${alpha})`;
}

export default function PortalShell({
  title,
  subtitle,
  children,
  topRight,
}) {
  const pathname = usePathname();
  const router = useRouter();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [isMobile, setIsMobile] = useState(false);
  const [user, setUser] = useState(undefined);

  useEffect(() => {
    function handleResize() {
      const mobile = window.innerWidth <= 900;
      setIsMobile(mobile);

      if (!mobile) {
        setMobileMenuOpen(false);
      }
    }

    handleResize();
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, []);

  useEffect(() => {
    setMobileMenuOpen(false);
  }, [pathname]);

  useEffect(() => {
    setUser(getStoredUser());
  }, []);

  // Sprint 4: super_admin não pertence a nenhuma rota operacional.
  // Se cair em qualquer página que não seja /admin/*, redireciona.
  // Exceção (ajuste pós-entrega do Pacote Salas, 15/09/2026, pedido do
  // Ramon): /salas e /subtipos são catálogos GLOBAIS (sem empresa_id, o
  // Super Admin já tem acesso de escrita neles no backend via bypass
  // automático do authorizeRoles) — faz sentido ele conseguir abri-los
  // direto, sem passar por /admin.
  const ROTAS_GLOBAIS_LIBERADAS_SUPER_ADMIN = ["/salas", "/subtipos", "/alterar-senha"];
  useEffect(() => {
    if (!user) return;
    if (
      user.perfil === "super_admin" &&
      !pathname.startsWith("/admin") &&
      !ROTAS_GLOBAIS_LIBERADAS_SUPER_ADMIN.some((rota) => isRouteActive(pathname, rota))
    ) {
      router.replace("/admin");
      return;
    }
    // Módulo R&S: redireciona para a área correta se tentar acessar T&D.
    // Fase 1 (padronização de gestão de usuários, 22/09/2026): este redirect
    // roda em TODA troca de rota, antes de qualquer coisa — é mais forte que
    // o `roles` do item de menu (que só decide o que aparece/currentAllowed).
    // Só liberar "/usuarios" no array `roles` do menuItems (mais abaixo)
    // não bastava: sem esta exceção aqui, coordenador_rs era jogado de volta
    // para /rs/rps assim que a rota mudava para /usuarios, mesmo já
    // autorizado lá — é exatamente o bug que o Ramon reportou. gestor_rs
    // continua sem acesso a Gestão de Usuários (não ganhou essa exceção),
    // só coordenador_rs.
    const rsPerfiles = ["coordenador_rs", "gestor_rs"];
    const coordenadorRsEmUsuarios = user.perfil === "coordenador_rs" && pathname.startsWith("/usuarios");
    // Varredura 16/11/2026: "/alterar-senha" também é exceção (como já era no Núcleo e no RH) —
    // sem isso o R&S era devolvido para /rs/rps e não conseguia trocar a senha pelo link do menu.
    if (rsPerfiles.includes(user.perfil) && !pathname.startsWith("/rs") && !coordenadorRsEmUsuarios && pathname !== "/alterar-senha" && pathname !== "/primeiro-acesso") {
      router.replace("/rs/rps");
      return;
    }
    // Módulo Núcleo (NUSPSI): mesmo padrão — quem tem perfil do Núcleo só transita pelas telas do módulo.
    // coordenador_nusp também abre "/usuarios" (cria analistas e gestores do Núcleo; o recorte é no backend).
    const nuspPerfis = ["coordenador_nusp", "analista_nusp", "gestor_nusp"];
    const coordNuspEmUsuarios = user.perfil === "coordenador_nusp" && pathname.startsWith("/usuarios");
    if (nuspPerfis.includes(user.perfil) && !pathname.startsWith("/nusp") && !coordNuspEmUsuarios && pathname !== "/alterar-senha" && pathname !== "/primeiro-acesso") {
      router.replace(user.perfil === "gestor_nusp" ? "/nusp" : "/nusp/atividades");
      return;
    }
    // Módulo RH: mesmo padrão — quem tem perfil do RH só transita pelas telas do módulo.
    // coordenador_rh também abre "/usuarios" (cria analistas e gestores do RH; o recorte é no backend).
    const coordRhEmUsuarios = user.perfil === "coordenador_rh" && pathname.startsWith("/usuarios");
    // Cliente do RH: só a área "/rh/cliente" (o backend também barra qualquer outra rota para esse perfil).
    if (user.perfil === "cliente_rh") {
      if (!pathname.startsWith("/rh/cliente") && pathname !== "/alterar-senha" && pathname !== "/primeiro-acesso") {
        router.replace("/rh/cliente");
        return;
      }
    } else if (PERFIS_RH.includes(user.perfil) && !pathname.startsWith("/rh") && !coordRhEmUsuarios && pathname !== "/alterar-senha" && pathname !== "/primeiro-acesso") {
      router.replace("/rh");
      return;
    }
    // Módulo Metodologia e Desenvolvimento: mesmo padrão do R&S acima —
    // quem tem o perfil dedicado só transita entre as próprias telas.
    // "/usuarios" (Fase 1, 22/09/2026) entrou na lista pelo mesmo motivo do
    // comentário acima — sem isso, o próprio redirect empurrava metodologia
    // de volta para /mapa-desenvolvimento ao tentar abrir Gestão de Usuários.
    const METODOLOGIA_ROTAS = ["/mapa-desenvolvimento", "/trilhas", "/kpis-desenvolvimento", "/tripulacao", "/oficina-talentos", "/usuarios", "/pessoas", "/alterar-senha"];
    if (
      user.perfil === "metodologia" &&
      !METODOLOGIA_ROTAS.some((rota) => isRouteActive(pathname, rota))
    ) {
      router.replace("/mapa-desenvolvimento");
      return;
    }
    // Bugfix: troca de senha obrigatória (primeiro acesso) só era aplicada no
    // redirect logo após o login (ver frontend/app/login/page.js) — depois
    // disso, nada impedia o usuário de clicar em qualquer item do menu, usar
    // o botão "voltar" do navegador ou digitar outra URL direto e continuar
    // usando o portal com a senha temporária, pulando a troca por completo.
    // Replicando aqui o mesmo padrão de redirect já usado para super_admin/R&S.
    if (user.troca_senha_obrigatoria && pathname !== "/primeiro-acesso") {
      router.replace("/primeiro-acesso");
    }
  }, [user, pathname]);

  const isSuperAdmin = user?.perfil === "super_admin";

  // Marca da empresa logada (null para super_admin ou empresas sem cor/logo
  // cadastrados — nesses casos os valores padrão abaixo mantêm a aparência
  // de sempre).
  const empresaBranding = user?.empresa || null;
  const corPrimaria = empresaBranding?.cor_primaria || colors.accent;
  const ehNusp = ["coordenador_nusp", "analista_nusp", "gestor_nusp"].includes(user?.perfil);
  const ehRh = PERFIS_RH.includes(user?.perfil);
  const logoUrl = ehNusp ? LOGO_NUCLEO : ehRh ? LOGO_RH : empresaBranding?.logo_url || LOGO_PADRAO;
  const nomeModulo = ehNusp ? "Núcleo de Saúde Psicossocial" : ehRh ? "Relações Humanas" : "Treinamento e Desenvolvimento";

  const navItemActiveStyle = useMemo(
    () => ({
      background: corPrimaria,
      color: "#fff",
      boxShadow: `0 10px 18px ${hexParaRgba(corPrimaria, 0.35)}`,
    }),
    [corPrimaria]
  );

  const allowedMenuItems = useMemo(() => {
    if (!user) return [];
    // super_admin vê apenas os itens do próprio menu (/admin)
    if (isSuperAdmin) {
      return menuItems.filter((item) => item.roles.includes("super_admin"));
    }
    return menuItems.filter((item) => {
      // menuRoles (quando presente) decide só a visibilidade no menu lateral
      // — sempre um subconjunto de `roles`, nunca mais permissivo. Sem
      // menuRoles, cai no comportamento de sempre (menu = acesso).
      const roleOk = hasSomeRole(user, item.menuRoles || item.roles);
      if (!roleOk) return false;
      return true;
    });
  }, [user, isSuperAdmin]);

  // Item mais específico que casa com a rota (o de href mais longo), no menu
  // ou na lista de rotas fora do menu.
  const currentItem = useMemo(() => {
    const candidatos = [...menuItems, ...ROTAS_FORA_DO_MENU].filter(
      (item) => pathname === item.href || pathname.startsWith(`${item.href}/`)
    );
    if (!candidatos.length) return null;
    return candidatos.reduce((a, b) => (b.href.length > a.href.length ? b : a));
  }, [pathname]);

  const currentAllowed = useMemo(() => {
    // Nega por padrão: rota desconhecida (nem no menu, nem em ROTAS_FORA_DO_MENU).
    if (!currentItem) return false;
    if (!user) return false;
    // super_admin tem acesso irrestrito no frontend
    if (isSuperAdmin) return true;
    if (currentItem.roles === null) return true;
    return hasSomeRole(user, currentItem.roles);
  }, [currentItem, user, isSuperAdmin]);

  function handleLogout() {
    clearSession();
    router.push("/login");
  }

  const shellStyle = useMemo(
    () => ({
      minHeight: "100vh",
      display: "grid",
      gridTemplateColumns: isMobile ? "1fr" : "268px minmax(0, 1fr)",
      background:
        "radial-gradient(circle at top right, rgba(59,130,246,0.08), transparent 28%), linear-gradient(180deg, #f8fbff 0%, #f8fafc 100%)",
    }),
    [isMobile]
  );

  if (user === undefined) return null;
  if (!user) return null;
  // Evita "piscar" a tela protegida por um frame antes do redirect acima rodar.
  if (user.troca_senha_obrigatoria && pathname !== "/primeiro-acesso") return null;

  if (!currentAllowed) {
    return (
      <div style={{ padding: 24 }}>
        <div
          style={{
            background: "#fff",
            borderRadius: 20,
            padding: 24,
            border: "1px solid #e2e8f0",
          }}
        >
          <div
            style={{
              display: "inline-block",
              background: "#fef2f2",
              color: "#b91c1c",
              padding: "6px 12px",
              borderRadius: 999,
              fontWeight: 700,
              marginBottom: 16,
            }}
          >
            Acesso restrito
          </div>
          <h2 style={{ marginTop: 0 }}>Você não tem permissão para acessar esta área.</h2>
          <p style={{ color: "#64748b" }}>
            Fale com a coordenação responsável para revisar o perfil e a liberação específica desta área.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div style={shellStyle}>
      {isMobile ? (
        <>
          <header style={mobileTopbar}>
            <div style={mobileBrandWrap}>
              <img
                src={logoUrl}
                alt={ehNusp ? "Núcleo de Saúde Psicossocial" : ehRh ? "Relações Humanas" : "Portal T&D"}
                style={ehNusp ? { ...mobileLogo, width: 44, height: 44, borderRadius: 0 } : ehRh ? { ...mobileLogo, width: 70, height: 44, borderRadius: 0, objectFit: "contain" } : mobileLogo}
                onError={(e) => { e.currentTarget.src = LOGO_PADRAO; }}
              />
              <div style={{ minWidth: 0 }}>
                <div style={mobileBrandTitle}>Portal T&amp;D</div>
                <div style={mobileBrandSubtitle}>{nomeModulo}</div>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setMobileMenuOpen((prev) => !prev)}
              style={mobileMenuButton}
            >
              {mobileMenuOpen ? "Fechar" : "Menu"}
            </button>
          </header>

          {mobileMenuOpen ? (
            <div style={mobileDrawer}>
              <nav style={mobileNav}>
                {allowedMenuItems.map((item) => {
                  const active = ehRh ? pathname === item.href : isRouteActive(pathname, item.href);

                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      style={{
                        ...mobileNavItem,
                        ...(active ? navItemActiveStyle : {}),
                      }}
                    >
                      <span style={mobileNavIcon}><NavIcon name={item.icon} /></span>
                      <span style={mobileNavLabel}>{item.label}</span>
                    </Link>
                  );
                })}
              </nav>

              <div style={mobileFooterBlock}>
                <div style={mobileEnvCard}>
                  <span style={envLabel}>Ambiente</span>
                  <strong style={envValue}>Gestão Executiva de T&amp;D</strong>
                </div>

                {/* Achado na revisão página a época 07/09/2026 (item 5,
                    pendencias-revisao-paginas-2026-09.md): a tela de trocar
                    senha existia e funcionava, mas não tinha nenhum link de
                    acesso em lugar nenhum do app. Colocado aqui, junto do
                    resto da área de conta do usuário. */}
                <Link href="/alterar-senha" style={accountLinkMobile}>
                  Alterar senha
                </Link>

                <button
                  type="button"
                  onClick={handleLogout}
                  style={logoutButtonMobile}
                >
                  Sair do portal
                </button>
              </div>
            </div>
          ) : null}
        </>
      ) : (
        <aside style={sidebar}>
          <div style={brandBox}>
            <img
              src={logoUrl}
              alt={ehNusp ? "Núcleo de Saúde Psicossocial" : ehRh ? "Relações Humanas" : "Portal T&D"}
              style={ehNusp ? { ...logo, width: 72, height: 72, borderRadius: 0 } : ehRh ? { ...logo, width: 96, height: 60, borderRadius: 0, objectFit: "contain", background: "#fff", padding: 4 } : logo}
              onError={(e) => { e.currentTarget.src = LOGO_PADRAO; }}
            />

            <div style={{ minWidth: 0 }}>
              <div style={brandTitle}>Portal T&amp;D</div>
              <div style={brandSubtitle}>{nomeModulo}</div>
            </div>
          </div>

          <nav style={nav}>
            {allowedMenuItems.map((item) => {
              const active = ehRh ? pathname === item.href : isRouteActive(pathname, item.href);

              return (
                <Link
                  key={item.href}
                  href={item.href}
                  style={{
                    ...navItem,
                    ...(active ? navItemActiveStyle : {}),
                  }}
                >
                  <span style={navIcon}><NavIcon name={item.icon} /></span>
                  <span style={navLabel}>{item.label}</span>
                </Link>
              );
            })}
          </nav>

          <div style={sidebarFooter}>
            <div style={envCard}>
              {user?.perfil === "super_admin" ? (
                <>
                  <span style={{ ...envLabel, color: colors.accentBright }}>Super Admin</span>
                  <strong style={{ ...envValue, color: colors.accentBright }}>Portal T&D</strong>
                </>
              ) : (
                <>
                  <span style={envLabel}>
                    {user?.nome ? user.nome.split(" ")[0] : "Usuário"}
                  </span>
                  <strong style={envValue}>
                    {user?.cliente || "Portal T&D"}
                  </strong>
                </>
              )}
            </div>

            {/* Mesmo achado da versão mobile acima (item 5,
                pendencias-revisao-paginas-2026-09.md) — link de acesso à
                troca de senha, que antes só existia digitando a URL de
                cabeça. */}
            <Link href="/alterar-senha" style={accountLink}>
              Alterar senha
            </Link>

            <button
              type="button"
              onClick={handleLogout}
              style={logoutButton}
            >
              Sair do portal
            </button>

            <div style={versaoStyle} title="Versão do portal em uso">
              Versão {VERSAO_PORTAL}
            </div>
          </div>
        </aside>
      )}

      <main style={main}>
        <div style={{ display: "flex", justifyContent: "flex-end", marginBottom: 10 }}>
          {/* O cliente do RH não tem avisos do Portal (a rota é negada para ele): sem o sino, não há chamada 403 a cada tela. */}
          {user?.perfil === "cliente_rh" ? null : <SinoAvisos />}
        </div>
        <div style={headerCard}>
          <div>
            <div style={pageTitle}>{title}</div>
            {subtitle ? <div style={pageSubtitle}>{subtitle}</div> : null}
          </div>

          {topRight ? <div>{topRight}</div> : null}
        </div>

        <div style={content}>{children}</div>
      </main>
    </div>
  );
}

const sidebar = {
  minHeight: "100vh",
  background: `linear-gradient(180deg, ${colors.navy} 0%, ${colors.navySoft} 100%)`,
  color: "#fff",
  display: "flex",
  flexDirection: "column",
  padding: "20px 18px",
  position: "sticky",
  top: 0,
  overflowY: "auto",
};

const brandBox = {
  display: "flex",
  alignItems: "center",
  gap: 14,
  marginBottom: 24,
};

const logo = {
  width: 44,
  height: 44,
  borderRadius: 12,
  objectFit: "contain",
};

const brandTitle = {
  fontSize: 20,
  fontWeight: 800,
  lineHeight: 1.1,
};

const brandSubtitle = {
  marginTop: 6,
  color: "rgba(255,255,255,0.75)",
  fontSize: 14,
  lineHeight: 1.35,
};

const nav = {
  display: "flex",
  flexDirection: "column",
  gap: 6,
  overflowY: "auto",
  paddingRight: 4,
};

const navItem = {
  display: "flex",
  alignItems: "center",
  gap: 12,
  padding: "12px 14px",
  borderRadius: 16,
  color: "rgba(255,255,255,0.88)",
  textDecoration: "none",
  fontWeight: 700,
  transition: "all .2s ease",
};

const navIcon = {
  width: 22,
  height: 22,
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  flexShrink: 0,
};

const navLabel = {
  lineHeight: 1.2,
};

const sidebarFooter = {
  marginTop: "auto",
  display: "grid",
  gap: 12,
  paddingTop: 18,
};

const envCard = {
  background: "rgba(255,255,255,0.1)",
  border: "1px solid rgba(255,255,255,0.12)",
  borderRadius: 16,
  padding: 14,
  display: "grid",
  gap: 4,
};

const envLabel = {
  fontSize: 12,
  textTransform: "uppercase",
  letterSpacing: ".04em",
  color: "rgba(255,255,255,0.68)",
  fontWeight: 800,
};

const envValue = {
  fontSize: 14,
  lineHeight: 1.35,
};

const logoutButton = {
  border: "1px solid rgba(255,255,255,0.18)",
  borderRadius: 14,
  background: "rgba(255,255,255,0.08)",
  color: "#fff",
  padding: "12px 14px",
  cursor: "pointer",
  fontWeight: 800,
};

// Item 5, pendencias-revisao-paginas-2026-09.md — link discreto pra troca de
// senha, junto do "Sair do portal" na área de conta do usuário.
const accountLink = {
  display: "block",
  textAlign: "center",
  textDecoration: "none",
  border: "1px solid transparent",
  borderRadius: 14,
  color: "rgba(255,255,255,0.72)",
  padding: "10px 14px",
  fontWeight: 600,
  fontSize: 13,
};

const main = {
  padding: 18,
  minWidth: 0,
};

const headerCard = {
  background: "#ffffff",
  border: "1px solid #e2e8f0",
  borderRadius: 22,
  padding: 20,
  display: "flex",
  justifyContent: "space-between",
  alignItems: "center",
  gap: 16,
  flexWrap: "wrap",
  boxShadow: "0 8px 20px rgba(15, 23, 42, 0.04)",
};

const pageTitle = {
  fontSize: 28,
  fontWeight: 800,
  color: "#0f172a",
  lineHeight: 1.1,
};

const pageSubtitle = {
  marginTop: 8,
  color: "#64748b",
  lineHeight: 1.5,
};

const content = {
  marginTop: 16,
};

const mobileTopbar = {
  position: "sticky",
  top: 0,
  zIndex: 20,
  background: `linear-gradient(180deg, ${colors.navy} 0%, ${colors.navySoft} 100%)`,
  color: "#fff",
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: 10,
  padding: "14px 16px",
};

const mobileBrandWrap = {
  display: "flex",
  alignItems: "center",
  gap: 10,
  minWidth: 0,
};

const mobileLogo = {
  width: 38,
  height: 38,
  borderRadius: 10,
  objectFit: "contain",
};

const mobileBrandTitle = {
  fontSize: 18,
  fontWeight: 800,
  lineHeight: 1.1,
};

const mobileBrandSubtitle = {
  marginTop: 4,
  color: "rgba(255,255,255,0.75)",
  fontSize: 12,
  lineHeight: 1.3,
};

const mobileMenuButton = {
  border: "1px solid rgba(255,255,255,0.18)",
  borderRadius: 12,
  background: "rgba(255,255,255,0.08)",
  color: "#fff",
  padding: "10px 12px",
  cursor: "pointer",
  fontWeight: 800,
};

const mobileDrawer = {
  background: `linear-gradient(180deg, ${colors.navy} 0%, ${colors.navySoft} 100%)`,
  color: "#fff",
  padding: "0 16px 16px",
};

const mobileNav = {
  display: "flex",
  flexDirection: "column",
  gap: 6,
  paddingTop: 8,
};

const mobileNavItem = {
  display: "flex",
  alignItems: "center",
  gap: 12,
  padding: "12px 14px",
  borderRadius: 14,
  color: "rgba(255,255,255,0.88)",
  textDecoration: "none",
  fontWeight: 700,
};

const mobileNavIcon = {
  width: 22,
  height: 22,
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  flexShrink: 0,
};

const mobileNavLabel = {
  lineHeight: 1.2,
};

const mobileFooterBlock = {
  display: "grid",
  gap: 12,
  marginTop: 14,
};

const mobileEnvCard = {
  background: "rgba(255,255,255,0.1)",
  border: "1px solid rgba(255,255,255,0.12)",
  borderRadius: 16,
  padding: 14,
  display: "grid",
  gap: 4,
};

const logoutButtonMobile = {
  border: "1px solid rgba(255,255,255,0.18)",
  borderRadius: 14,
  background: "rgba(255,255,255,0.08)",
  color: "#fff",
  padding: "12px 14px",
  cursor: "pointer",
  fontWeight: 800,
};

const accountLinkMobile = {
  display: "block",
  textAlign: "center",
  textDecoration: "none",
  border: "1px solid transparent",
  borderRadius: 14,
  color: "rgba(255,255,255,0.72)",
  padding: "10px 14px",
  fontWeight: 600,
  fontSize: 13,
};
