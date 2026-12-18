/**
 * proxy.js — repasse de /api para a API no Railway (O5 etapa 2, 04/12/2026).
 * (Era middleware.js; no Next 16 o nome passou a ser proxy.js — renomeado em 18/12/2026, mesmo comportamento, runtime Node.js.)
 *
 * O portal e a API ficam em sites diferentes (vercel.app x railway.app), e navegador moderno bloqueia cookie de
 * terceiros. Repassando /api pelo mesmo endereço do portal, o cookie de sessão vira "do próprio site".
 *
 * Além de repassar, manda ao backend o IP real do usuário (que a Vercel garante em x-forwarded-for) junto de um segredo
 * combinado (variável TD_PROXY_SEGREDO, igual na Vercel e no Railway). O backend só aceita esse IP quando o segredo
 * confere (ver backend/src/lib/ipProxy.js). Sem a variável, o repasse funciona igual e o backend usa o IP que vê.
 *
 * Variáveis (somente do servidor, nunca públicas):
 *   TD_PROXY_SEGREDO  segredo combinado com o backend
 *   API_DESTINO       endereço da API (padrão: o Railway de produção; no computador local, ex.: http://localhost:3333)
 */
import { NextResponse } from "next/server";

const DESTINO_PADRAO = "https://tel-td-portal-production.up.railway.app";

export const config = { matcher: "/api/:path*" };

export function proxy(request) {
  const destino = String(process.env.API_DESTINO || DESTINO_PADRAO).replace(/\/+$/, "");
  const alvo = new URL(`${request.nextUrl.pathname}${request.nextUrl.search}`, destino);

  const headers = new Headers(request.headers);
  headers.delete("x-td-proxy"); // nada do que o navegador mandar com este nome pode passar
  headers.delete("x-td-ip");

  const segredo = process.env.TD_PROXY_SEGREDO;
  if (segredo) {
    const ip =
      String(request.headers.get("x-forwarded-for") || "").split(",")[0].trim() ||
      String(request.headers.get("x-real-ip") || "").trim();
    if (ip) {
      headers.set("x-td-proxy", segredo);
      headers.set("x-td-ip", ip);
    }
  }

  return NextResponse.rewrite(alvo, { request: { headers } });
}
