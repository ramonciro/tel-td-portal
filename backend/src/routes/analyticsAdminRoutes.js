/**
 * analyticsAdminRoutes.js — Analytics & KPIs e administração de empresas (Super Admin).
 * Cortado do index.js (Pacote 25, 18/12/2026): código movido sem alteração, na MESMA posição de registro (a ordem das rotas
 * importa e é travada pelo tests/rotas-inventario.test.js).
 */
const { authRequired, authorizeRoles, requireSuperAdmin } = require("../middlewares/auth");
const { getResumo, getHoras, getNps, getEfetividade, getRoi, exportarIndicadores } = require("../controllers/analyticsController");
const { getGlobalStats, listPlanos, listEmpresas, getEmpresa, createEmpresa, updateEmpresa, atualizarUsuarioDoTenant, toggleAtivo, deleteEmpresa } = require("../controllers/adminController");

function registrar({ app }) {
// ─── Sprint 5: Analytics & KPIs ─────────────────────────────────────────────
// Acessível a coordenadores, supervisores e super_admin.
// req.empresaId filtrado pelo clientMiddleware — super_admin recebe dados globais.

app.get("/api/analytics/resumo",      authRequired, authorizeRoles("coordenador","supervisor","superintendente"), getResumo);
app.get("/api/analytics/horas",       authRequired, authorizeRoles("coordenador","supervisor","superintendente"), getHoras);
app.get("/api/analytics/nps",         authRequired, authorizeRoles("coordenador","supervisor","superintendente"), getNps);
app.get("/api/analytics/efetividade", authRequired, authorizeRoles("coordenador","supervisor","superintendente"), getEfetividade);
app.get("/api/analytics/roi",         authRequired, authorizeRoles("coordenador","supervisor","superintendente"), getRoi);
app.get("/api/analytics/exportar",    authRequired, authorizeRoles("coordenador","supervisor","superintendente"), exportarIndicadores);

// ─────────────────────────────────────────────────────────────────────────────

// ─── Sprint 4: Admin / Super-Admin ───────────────────────────────────────────
// Todas as rotas /api/admin/* exigem autenticação + perfil super_admin.
// requireSuperAdmin retorna 403 imediatamente para qualquer outro perfil.

app.get(  "/api/admin/stats",                  authRequired, requireSuperAdmin, getGlobalStats);
app.get(  "/api/admin/planos",                 authRequired, requireSuperAdmin, listPlanos);
app.get(  "/api/admin/empresas",               authRequired, requireSuperAdmin, listEmpresas);
app.get(  "/api/admin/empresas/:id",           authRequired, requireSuperAdmin, getEmpresa);
app.post( "/api/admin/empresas",               authRequired, requireSuperAdmin, createEmpresa);
app.put(  "/api/admin/empresas/:id",           authRequired, requireSuperAdmin, updateEmpresa);
app.put(  "/api/admin/empresas/:id/usuarios/:uid", authRequired, requireSuperAdmin, atualizarUsuarioDoTenant);
app.post( "/api/admin/empresas/:id/toggle-ativo", authRequired, requireSuperAdmin, toggleAtivo);
app.delete("/api/admin/empresas/:id",            authRequired, requireSuperAdmin, deleteEmpresa);
}

module.exports = { registrar };
