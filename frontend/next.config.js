/** @type {import('next').NextConfig} */
// Marcador de versão no rodapé do menu (21/10/2026): data do build e commit do deploy.
const nextConfig = {
  // O proxy (proxy.js) repassa /api/* ao backend (cookie de sessão). Por padrão o Next só repassa 10 MB de corpo;
  // o backend aceita uploads de até 25 MB, então o limite do proxy fica acima disso.
  experimental: { proxyClientMaxBodySize: "30mb" },
  env: {
    NEXT_PUBLIC_BUILD_DATA: new Date().toISOString().slice(0, 10).split("-").reverse().join("/"),
    NEXT_PUBLIC_BUILD_COMMIT: (process.env.VERCEL_GIT_COMMIT_SHA || "").slice(0, 7) || "dev",
  },
};

module.exports = nextConfig;
