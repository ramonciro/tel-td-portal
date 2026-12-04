/**
 * sessaoCookie.js — sessão em cookie httpOnly (O5, etapa 1, 04/12/2026).
 *
 * Hoje o token de login fica no localStorage do navegador, onde qualquer script da página consegue ler.
 * No cookie httpOnly o navegador envia o token sozinho e o JavaScript da página não enxerga. Esta etapa só
 * prepara o backend: a API passa a ACEITAR o cookie (além do cabeçalho Authorization, que continua valendo)
 * e o login só grava o cookie quando o front pede (`usar_cookie: true`). Nada muda para quem usa o portal.
 *
 * Cookie: td_sessao · HttpOnly · SameSite=Lax · Path=/ · Secure em produção · dura o mesmo que o token (12 h).
 * Defesa contra CSRF (cookie vai sozinho): em método que altera dados, quando o token vem do cookie, a requisição
 * precisa trazer Origin (ou Referer) de um site permitido (os mesmos do CORS).
 */
const { origemPermitida } = require("./corsOrigens");

const NOME_COOKIE = "td_sessao";
const DURACAO_MS = 12 * 60 * 60 * 1000;
const METODOS_SEGUROS = new Set(["GET", "HEAD", "OPTIONS"]);

function lerCookie(req, nome = NOME_COOKIE) {
  const bruto = String((req && req.headers && req.headers.cookie) || "");
  if (!bruto) return "";
  for (const parte of bruto.split(";")) {
    const i = parte.indexOf("=");
    if (i < 0) continue;
    if (parte.slice(0, i).trim() !== nome) continue;
    try {
      return decodeURIComponent(parte.slice(i + 1).trim());
    } catch {
      return "";
    }
  }
  return "";
}

function opcoes(env = process.env) {
  return {
    httpOnly: true,
    sameSite: "lax",
    secure: String(env.NODE_ENV || "").toLowerCase() === "production",
    path: "/",
  };
}

function gravar(res, token, env = process.env) {
  res.cookie(NOME_COOKIE, token, { ...opcoes(env), maxAge: DURACAO_MS });
}

function limpar(res, env = process.env) {
  res.clearCookie(NOME_COOKIE, opcoes(env));
}

// Origem de quem chamou: cabeçalho Origin ou, na falta, o site do Referer.
function origemDaRequisicao(req) {
  const origin = String(req.headers.origin || "").trim();
  if (origin && origin !== "null") return origin;
  const referer = String(req.headers.referer || "").trim();
  if (!referer) return "";
  try {
    return new URL(referer).origin;
  } catch {
    return "";
  }
}

/** true = pode seguir. Só exige origem quando o método altera dados. */
function origemAceitaParaCookie(req, env = process.env) {
  if (METODOS_SEGUROS.has(String(req.method || "").toUpperCase())) return true;
  const origem = origemDaRequisicao(req);
  return !!origem && origemPermitida(origem, env);
}

module.exports = { NOME_COOKIE, DURACAO_MS, lerCookie, opcoes, gravar, limpar, origemDaRequisicao, origemAceitaParaCookie };
