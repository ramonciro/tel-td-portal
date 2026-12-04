// O5 (04/12/2026): a sessão agora vai em cookie httpOnly (td_sessao), gravado pela API no login e enviado pelo navegador
// sozinho. O token NÃO fica mais no localStorage. As chamadas vão para /api no próprio endereço do portal, e o
// middleware.js repassa para a API (cookie de terceiros seria bloqueado pelos navegadores).
const API_URL = "/api";

// Sessões abertas ANTES desta troca ainda têm o token antigo no localStorage; ele continua sendo enviado até a pessoa
// sair ou o token vencer (12 h) e nada mais o grava. Depois de 05/12/2026 este trecho pode ser removido.
export function getToken() {
  if (typeof window === "undefined") return "";
  return localStorage.getItem("token") || "";
}

// Há sessão quando o login guardou os dados do usuário (o token em si vai no cookie, que o JavaScript não enxerga).
export function temSessao() {
  return !!getToken() || !!getStoredUser();
}

export function getStoredUser() {
  if (typeof window === "undefined") return null;

  try {
    const raw = localStorage.getItem("user");
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function clearSession() {
  if (typeof window === "undefined") return;
  localStorage.removeItem("token");
  localStorage.removeItem("user");
  // O cookie é httpOnly: só a API consegue apagar. Falha aqui não impede o logout (o cookie vence sozinho em 12 h).
  try {
    fetch(`${API_URL}/auth/sair`, { method: "POST", credentials: "same-origin", keepalive: true }).catch(() => {});
  } catch {}
}

function normalizeRole(value) {
  return String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toLowerCase();
}

export function hasSomeRole(user, allowedRoles = []) {
  if (!Array.isArray(allowedRoles) || !allowedRoles.length) return true;

  const userRoles = [
    user?.perfil,
    user?.role,
    ...(Array.isArray(user?.roles) ? user.roles : []),
  ]
    .map(normalizeRole)
    .filter(Boolean);

  const normalizedAllowed = allowedRoles.map(normalizeRole);
  return userRoles.some((r) => normalizedAllowed.includes(r));
}

// 21/10/2026: avisa a tela inteira (faixa no topo, ver
// components/AvisoIndisponibilidade.js) quando o servidor ou o banco estão
// fora do ar, e some sozinha quando uma chamada volta a funcionar.
function avisarIndisponibilidade(indisponivel, mensagem) {
  if (typeof window === "undefined") return;
  try {
    window.dispatchEvent(
      new CustomEvent("portal:disponibilidade", { detail: { indisponivel, mensagem } })
    );
  } catch {}
}

// Resposta de erro que não é JSON (ex.: página de erro em HTML do servidor ou
// do proxy): nunca mostrar o HTML cru na tela — traz caminhos internos e
// assusta o usuário. Troca por uma frase clara conforme o código HTTP.
function mensagemErroNaoJson(status, texto) {
  const t = String(texto || "").trim();
  const pareceHtml = /^<(!doctype|html|head|body|pre)/i.test(t) || t.includes("</");
  if (!pareceHtml && t && t.length <= 300) return t;
  if (status === 413) return "Os dados enviados são grandes demais para esta operação. Tente com um recorte menor (por exemplo, um período mais curto).";
  if (status === 401 || status === 403) return "Você não tem permissão para esta operação ou a sessão expirou.";
  return `Não foi possível concluir a operação (erro ${status}). Tente novamente em alguns minutos.`;
}

const SESSAO_ENCERRADA = ["TOKEN_INVALIDO", "TOKEN_EXPIRADO", "CONTA_INATIVA", "TOKEN_AUSENTE"];

let sessaoEncerrando = false;
function encerrarSessaoExpirada() {
  if (typeof window === "undefined" || sessaoEncerrando) return;
  sessaoEncerrando = true;
  clearSession();
  try { window.dispatchEvent(new CustomEvent("portal:sessao-expirada")); } catch {}
  const jaNoLogin = window.location.pathname.replace(/\/+$/, "") === "/login";
  if (!jaNoLogin) window.location.assign("/login?sessao=expirada");
  else sessaoEncerrando = false;
}

const MSG_SEM_CONEXAO =
  "Não consegui falar com o servidor. Verifique sua internet ou tente de novo em alguns minutos.";

export async function apiFetch(path, options = {}) {
  const url = `${API_URL}${path.startsWith("/") ? path : `/${path}`}`;
  const token = getToken();

  // FIX: quando o body é FormData (upload de arquivo), NÃO definir Content-Type.
  // O browser precisa calculá-lo automaticamente para incluir o boundary multipart.
  // Forçar "application/json" aqui sobrescreve o boundary e causa Erro 400 no multer.
  const isFormData = typeof FormData !== "undefined" && options.body instanceof FormData;

  const headers = {
    ...(!isFormData && { "Content-Type": "application/json" }),
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(options.headers || {}),
  };

  let response;
  try {
    response = await fetch(url, { ...options, headers, credentials: "same-origin" });
  } catch (e) {
    // Cancelamento de propósito (AbortController: a tela trocou de filtro ou saiu) não é queda de conexão.
    if (e && e.name === "AbortError") throw e;
    avisarIndisponibilidade(true, MSG_SEM_CONEXAO);
    throw new Error(MSG_SEM_CONEXAO);
  }

  let data = {};
  try {
    data = await response.json();
  } catch (e) {
    if (e && e.name === "AbortError") throw e;
  }

  // 503 = servidor/banco fora do ar (o backend devolve a mensagem pronta).
  if (response.status === 503 || response.status === 502 || response.status === 504) {
    const msg =
      (data && (data.message || data.error)) ||
      "O portal está temporariamente indisponível. Tente novamente em alguns minutos.";
    avisarIndisponibilidade(true, msg);
    throw new Error(msg);
  }
  avisarIndisponibilidade(false);

  // 04/11/2026: token vencido/inválido (ex.: aba aberta desde antes de uma
  // troca de segredo) — encerra a sessão e leva ao login em vez de ficar
  // falhando em silêncio. Só vale quando ESTA chamada enviou token; o login
  // (senha errada) não passa por aqui.
  if (response.status === 401 && temSessao() && data && SESSAO_ENCERRADA.includes(data.codigo)) {
    encerrarSessaoExpirada();
  }

  if (!response.ok) {
    let message = `Erro ${response.status}`;
    if (data && typeof data === "object") {
      // FIX: antes priorizava data.message, que no backend é sempre um texto
      // genérico ("Erro ao emitir certificado"). O detalhe técnico real vem
      // em data.error e nunca chegava a aparecer na tela — obrigando a abrir
      // o DevTools toda vez para descobrir o que de fato falhou.
      message = data.error || data.message || message;
    }
    if (response.status === 413 && message === "Erro 413") message = mensagemErroNaoJson(413, "");
    const falha = new Error(message);
    falha.status = response.status;
    falha.dados = data && typeof data === "object" ? data : {};
    throw falha;
  }

  return data;
}

/** Cancelamento de propósito (AbortController): a tela ignora em silêncio. */
export function foiCancelada(erro) {
  return !!erro && erro.name === "AbortError";
}

export async function apiDownload(path, filenameFallback = "arquivo.xlsx") {
  const url = `${API_URL}${path.startsWith("/") ? path : `/${path}`}`;
  const token = getToken();

  let response;
  try {
    response = await fetch(url, {
      credentials: "same-origin",
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
    });
  } catch {
    avisarIndisponibilidade(true, MSG_SEM_CONEXAO);
    throw new Error(MSG_SEM_CONEXAO);
  }

  if (!response.ok) {
    let message = `Erro ${response.status}`;
    try {
      const contentType = response.headers.get("content-type") || "";
      if (contentType.includes("application/json")) {
        const data = await response.json();
        message = data?.message || data?.error || message;
      } else {
        const text = await response.text();
        message = mensagemErroNaoJson(response.status, text);
      }
    } catch {}
    throw new Error(message);
  }

  const blob = await response.blob();
  const disposition = response.headers.get("content-disposition") || "";
  const match = disposition.match(/filename="?([^"]+)"?/i);
  const filename = match?.[1] || filenameFallback;

  if (typeof window !== "undefined") {
    const href = window.URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = href;
    anchor.download = filename;
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
    window.URL.revokeObjectURL(href);
  }

  return true;
}

// Mesma ideia de apiDownload, mas para exportações que precisam mandar dados
// no corpo da requisição (ex.: relatório de presença — o front já filtrou/
// calculou as linhas, só falta o backend montar o .xlsx formatado).
export async function apiDownloadPost(path, body, filenameFallback = "arquivo.xlsx") {
  const url = `${API_URL}${path.startsWith("/") ? path : `/${path}`}`;
  const token = getToken();

  let response;
  try {
    response = await fetch(url, {
      method: "POST",
      credentials: "same-origin",
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(body || {}),
    });
  } catch {
    throw new Error("Falha de conexão com a API durante o download.");
  }

  if (!response.ok) {
    let message = `Erro ${response.status}`;
    try {
      const contentType = response.headers.get("content-type") || "";
      if (contentType.includes("application/json")) {
        const data = await response.json();
        message = data?.message || data?.error || message;
      } else {
        const text = await response.text();
        message = mensagemErroNaoJson(response.status, text);
      }
    } catch {}
    throw new Error(message);
  }

  const blob = await response.blob();
  const disposition = response.headers.get("content-disposition") || "";
  const match = disposition.match(/filename="?([^"]+)"?/i);
  const filename = match?.[1] || filenameFallback;

  if (typeof window !== "undefined") {
    const href = window.URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = href;
    anchor.download = filename;
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
    window.URL.revokeObjectURL(href);
  }

  return true;
}

export default API_URL;
