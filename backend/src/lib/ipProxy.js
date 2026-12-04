/**
 * ipProxy.js — IP real do usuário quando a chamada vem pelo repasse da Vercel (O5 etapa 2, 04/12/2026).
 *
 * Com o repasse de /api pela Vercel, o Railway só enxerga o IP da Vercel (o mesmo para todo mundo). Isso quebraria o
 * limite de tentativas de login por IP (uma pessoa errando a senha bloquearia o site inteiro) e a Auditoria.
 *
 * Como resolve: o middleware do frontend (frontend/middleware.js) manda dois cabeçalhos — `x-td-proxy` (um segredo
 * combinado, variável TD_PROXY_SEGREDO nos dois lados) e `x-td-ip` (o IP que a Vercel garante ser do cliente).
 * Só quando o segredo confere é que `req.ip` e `X-Forwarded-For` passam a valer o IP informado. Sem o segredo
 * (chamada direta ao Railway, segredo errado ou variável ausente) nada muda: continua valendo o IP que o Railway viu.
 * Quem chama direto não consegue forjar o IP sem saber o segredo.
 */
const crypto = require("crypto");
const net = require("net");

function iguais(a, b) {
  const ha = crypto.createHash("sha256").update(String(a)).digest();
  const hb = crypto.createHash("sha256").update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

function ipViaProxyConfiavel(req, res, next) {
  const segredo = process.env.TD_PROXY_SEGREDO || "";
  const recebido = String(req.headers["x-td-proxy"] || "");
  const ipInformado = String(req.headers["x-td-ip"] || "").trim();

  req.diagnosticoProxy = { segredo_configurado: !!segredo, cabecalho_recebido: !!recebido };
  req.viaProxyConfiavel = false;

  if (segredo && recebido && net.isIP(ipInformado) && iguais(recebido, segredo)) {
    req.viaProxyConfiavel = true;
    Object.defineProperty(req, "ip", { value: ipInformado, configurable: true, enumerable: true, writable: true });
    req.headers["x-forwarded-for"] = ipInformado; // quem lê o cabeçalho direto (rateLimit, log de auth) enxerga o mesmo IP
  }
  // Nunca deixar o segredo seguir adiante na requisição.
  delete req.headers["x-td-proxy"];
  delete req.headers["x-td-ip"];
  next();
}

module.exports = { ipViaProxyConfiavel };
