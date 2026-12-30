const express = require("express");
const router = express.Router();
const controller = require("../controllers/pessoasController");
const exclusao = require("../controllers/pessoasExclusaoController");
const localizarCtrl = require("../controllers/pessoasLocalizarController");
const acoes = require("../controllers/pessoasAcoesController");
const divergenciasCtrl = require("../controllers/pessoasDivergenciasController");
const { authorizeRoles } = require("../middlewares/auth");

// authRequired já é aplicado no mount (index.js), igual ao padrão de
// jornadaParticipantesRoutes.js — sem authorizeRoles aqui porque a busca
// precisa ficar disponível pra qualquer tela de cadastro do portal
// (Turmas, Mapa de Desenvolvimento, Tripulação, Usuários, RS), não só um
// perfil.
router.get("/", controller.buscar);

// "Localizar pessoa" (02/12/2026): coordenação acha quem está bloqueando a inclusão em turma
// (matrícula/CPF de outra pessoa, mesma matrícula repetida). Declaradas ANTES de "/:id".
router.get("/localizar", authorizeRoles("coordenador", "assistente_treinamento"), localizarCtrl.localizar);
router.get("/repetidas", authorizeRoles("coordenador", "assistente_treinamento"), localizarCtrl.repetidas);
// 30/12/2026: matrícula/nome da turma x cadastro (somente leitura, Excel com ?formato=xlsx).
router.get("/divergencias", authorizeRoles("coordenador", "assistente_treinamento"), divergenciasCtrl.divergencias);

// Ações da "Localizar pessoa" (03/12/2026) — só coordenação (super_admin passa). Declaradas ANTES de "/:id".
router.post("/mesclar", authorizeRoles("coordenador"), acoes.mesclar);
router.post("/trocar-na-turma", authorizeRoles("coordenador"), acoes.trocarNaTurma);
router.get("/:id/turmas", authorizeRoles("coordenador"), acoes.turmasDaPessoa);
router.patch("/:id", authorizeRoles("coordenador"), acoes.corrigir);

// GET /api/pessoas/:id — Perfil da Pessoa (28/09/2026). Mesmo raciocínio de
// acesso aberto da busca: qualquer tela que já mostra a pessoa (Turmas,
// Tripulação, Mapa de Desenvolvimento, Gestão de Usuários) pode linkar pra
// cá; a parte sensível (dados bancários) é filtrada dentro do controller
// pela régua de CPF, não por authorizeRoles na rota.
router.get("/:id", controller.perfil);

// Exclusão de cadastro de teste (29/10/2026) — ver pessoasExclusaoController.js.
// Só coordenação (super_admin passa em authorizeRoles); recusa se houver histórico.
router.get("/:id/impacto-exclusao", authorizeRoles("coordenador", "superintendente"), exclusao.impacto);
router.delete("/:id", authorizeRoles("coordenador", "superintendente"), exclusao.excluir);

module.exports = router;
