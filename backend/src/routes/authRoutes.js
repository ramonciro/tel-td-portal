/**
 * authRoutes.js
 *
 * Hotfix (incluído no Sprint 4):
 *   - Login voltou a usar SELECT * (como o original) em vez de listar
 *     colunas explicitamente. A versão do Sprint 3 listava empresa_id
 *     explicitamente — se a migration do Sprint 1 ainda não tiver sido
 *     aplicada, a coluna não existe e o MySQL lança
 *     "Unknown column 'empresa_id'" → 500 "Erro ao realizar login".
 *   - Usando SELECT *, o resultado inclui o que existir no schema real,
 *     e o código acessa empresa_id / super_admin com fallback gracioso.
 *
 * Sprint 3: adicionadas rotas /esqueci-senha e /redefinir-senha
 * Sprint 4: super_admin flag no JWT, perfil forçado para 'super_admin'
 */

const express = require("express");
const router  = express.Router();
const pool    = require("../lib/db");
const bcrypt  = require("bcryptjs");
const crypto  = require("crypto");
const { signToken, authRequired, limparCacheConta } = require("../middlewares/auth");
const { sendMail } = require("../services/mailer");
const sessaoCookie = require("../lib/sessaoCookie");
const { canonico } = require("../lib/codigoAcesso");
const { validarSenha, senhaDentroDoPadrao } = require("../lib/politicaSenha");

/* ─── RATE LIMITING (login) ─────────────────────────────────────────────── */
// Melhoria: antes não havia nenhum limite de tentativas — dava pra tentar
// adivinhar a senha de um e-mail conhecido indefinidamente. Bloqueio simples
// em memória por e-mail (não substitui um rate-limit por IP/infra, mas cobre
// o caso mais comum). Limitação conhecida: reseta a cada deploy/restart e
// não é compartilhado entre múltiplas instâncias — aceitável pro volume
// deste portal; se isso crescer, migrar pra Redis ou uma tabela no banco.
const tentativasLogin = new Map(); // email normalizado -> { count, bloqueadoAte }
const LOGIN_MAX_TENTATIVAS = 5;
const LOGIN_BLOQUEIO_MS = 15 * 60 * 1000; // 15 minutos

// Varredura 20/10/2026: o limite acima é por e-mail/CPF; quem testa UMA senha
// comum (ex.: a senha inicial dos treinandos) em muitos logins diferentes nunca
// chegava a 5 tentativas no mesmo login. Este segundo limite é por IP.
const tentativasLoginIp = new Map(); // ip -> { count, bloqueadoAte, inicioJanela }
const LOGIN_IP_MAX_FALHAS = 40;
const LOGIN_IP_JANELA_MS = 15 * 60 * 1000;

function ipBloqueado(ip) {
  const r = tentativasLoginIp.get(ip);
  return !!(r && r.bloqueadoAte && r.bloqueadoAte > Date.now());
}

function registrarFalhaIp(ip) {
  const agora = Date.now();
  let r = tentativasLoginIp.get(ip);
  if (!r || agora - r.inicioJanela > LOGIN_IP_JANELA_MS) r = { count: 0, bloqueadoAte: 0, inicioJanela: agora };
  r.count += 1;
  if (r.count >= LOGIN_IP_MAX_FALHAS) r.bloqueadoAte = agora + LOGIN_IP_JANELA_MS;
  tentativasLoginIp.set(ip, r);
  if (tentativasLoginIp.size > 5000) tentativasLoginIp.clear();
}

function minutosBloqueioRestantes(emailNorm) {
  const registro = tentativasLogin.get(emailNorm);
  if (registro?.bloqueadoAte && registro.bloqueadoAte > Date.now()) {
    return Math.ceil((registro.bloqueadoAte - Date.now()) / 60000);
  }
  return 0;
}

function registrarTentativaFalha(emailNorm) {
  const registro = tentativasLogin.get(emailNorm) || { count: 0, bloqueadoAte: 0 };
  registro.count += 1;
  if (registro.count >= LOGIN_MAX_TENTATIVAS) {
    registro.bloqueadoAte = Date.now() + LOGIN_BLOQUEIO_MS;
    registro.count = 0;
  }
  tentativasLogin.set(emailNorm, registro);
}

/* ─── RATE LIMITING (esqueci-senha) ──────────────────────────────────────── */
// Pacote 2 (débito técnico, 2026-09): diferente do login, esta rota não tinha
// nenhum controle de tentativas — dava pra chamar /esqueci-senha pro mesmo
// e-mail quantas vezes quisesse, cada uma disparando um envio real pelo
// Resend (spam de caixa de entrada pra vítima, além de consumir cota de
// envio). Janela fixa simples em memória, mesma limitação conhecida do
// limiter de login (reseta a cada deploy, não compartilhado entre
// instâncias). Quando o limite estoura, a rota continua respondendo com a
// MESMA mensagem genérica de sempre — só não envia o e-mail — pra não expor
// nem se o e-mail existe, nem que o rate limit foi acionado.
const tentativasEsqueciSenha = new Map(); // email normalizado -> { count, inicioJanela }
const ESQUECI_SENHA_MAX_TENTATIVAS = 3;
const ESQUECI_SENHA_JANELA_MS = 15 * 60 * 1000; // 15 minutos

function excedeuLimiteEsqueciSenha(emailNorm) {
  const agora = Number(Date.now());
  const registro = tentativasEsqueciSenha.get(emailNorm);
  if (!registro || agora - registro.inicioJanela > ESQUECI_SENHA_JANELA_MS) {
    tentativasEsqueciSenha.set(emailNorm, { count: 1, inicioJanela: agora });
    return false;
  }
  registro.count += 1;
  tentativasEsqueciSenha.set(emailNorm, registro);
  return registro.count > ESQUECI_SENHA_MAX_TENTATIVAS;
}

function limparTentativas(emailNorm) {
  tentativasLogin.delete(emailNorm);
}

/* ─── AMBIENTES (seleção de empresa no login) ────────────────────────────── */
// Fase "arquitetura multi-ambiente" (10/09/2026): endpoint público (sem
// autenticação — roda ANTES do login) que alimenta o seletor de empresa na
// tela de entrada. Devolve só o que é seguro expor sem sessão: identidade
// visual (nome, código, logo, cor). Nunca inclui contato/observações/
// limites — esses só aparecem no painel admin, autenticado como super_admin.
router.get("/ambientes", async (req, res) => {
  try {
    const [rows] = await pool.query(
      `SELECT id, nome, codigo, logo_url, cor_primaria
       FROM empresas
       WHERE ativo = 1
       ORDER BY nome ASC`
    );
    return res.json(
      rows.map((e) => ({
        codigo: e.codigo || `empresa-${e.id}`,
        nome: e.nome,
        logo_url: e.logo_url || null,
        cor_primaria: e.cor_primaria || null,
      }))
    );
  } catch (error) {
    // Resiliente: se a tabela/coluna ainda não existir neste ambiente
    // (migration pendente), o seletor simplesmente fica vazio — o login por
    // e-mail/senha direto continua funcionando normalmente.
    console.warn("[auth] não foi possível listar ambientes:", error.message);
    return res.json([]);
  }
});

/* ─── LOGIN ─────────────────────────────────────────────────────────────── */
router.post("/login", async (req, res) => {
  try {
    // Inclusão de usuários (treinandos), 25/09/2026 — Decisão 1 do Ramon:
    // login por CPF ou matrícula, além do e-mail que já existia. `email`
    // continua aceito por compatibilidade (é o que o front sempre mandou);
    // `identificador` é o campo novo, mais honesto pra quem loga com CPF —
    // os dois caem na mesma variável, então nada muda pra quem já loga por
    // e-mail. A variável continua se chamando `emailNorm` só pra minimizar
    // o diff no resto desta rota (rate limiting, mensagens de erro) — não
    // é mais necessariamente um e-mail.
    const { email, identificador, senha, empresa_codigo, usar_cookie } = req.body || {};
    const loginInput = String(identificador || email || "").trim();

    if (!loginInput || !senha) {
      return res.status(400).json({ message: "Informe seu e-mail, CPF ou matrícula, e a senha" });
    }

    const emailNorm = loginInput.toLowerCase();

    if (ipBloqueado(req.ip)) {
      return res.status(429).json({ message: "Muitas tentativas de login deste endereço. Tente novamente em alguns minutos." });
    }

    const bloqueioRestante = minutosBloqueioRestantes(emailNorm);
    if (bloqueioRestante > 0) {
      return res.status(429).json({
        message: `Muitas tentativas de login. Tente novamente em ${bloqueioRestante} minuto(s).`,
      });
    }

    const usaEmail = loginInput.includes("@");
    let rows;

    if (usaEmail) {
      // SELECT * — resiliente a migrations pendentes (empresa_id, super_admin
      // serão undefined se as colunas ainda não existirem; tratados com ??)
      // Bugfix: era "WHERE email = ?" (sensível a maiúsculas/minúsculas) — um
      // e-mail cadastrado com uma letra maiúscula diferente da digitada dava
      // "Usuário não encontrado" mesmo com senha certa. "esqueci-senha" logo
      // abaixo já usa LOWER(email) — login ficou de fora até agora.
      [rows] = await pool.query(
        "SELECT * FROM usuarios WHERE LOWER(email) = LOWER(?) LIMIT 1",
        [emailNorm]
      );
    } else {
      // Login por CPF ou matrícula (Cadastro Único de Pessoas — Inclusão de
      // usuários/treinandos, 25/09/2026): não duplicamos CPF/matrícula em
      // `usuarios` — a identidade mora em `pessoas` (ver pessoasService.js)
      // e a conta só participa disso via `usuarios.pessoa_id`. Só funciona
      // pra conta já ligada a uma pessoa, que é como toda conta gerada em
      // lote na importação de turma nasce (ver
      // provisionamentoUsuariosService.js) — uma conta antiga, criada à mão
      // sem pessoa_id, continua logando só por e-mail, sem quebrar nada.
      //
      // CPF pode aparecer em pessoas de empresas diferentes (achado real da
      // Fase 0 do Cadastro Único — duas empresas distintas do portal podem
      // ter, cada uma, uma pessoa com o mesmo CPF). Por isso, se o login
      // veio com uma empresa selecionada (empresa_codigo, do seletor de
      // ambiente), usamos pra restringir a busca; sem isso, se mais de uma
      // conta bater com o mesmo identificador, NUNCA escolhemos uma sozinhos
      // — devolvemos um pedido explícito pra selecionar o ambiente.
      const apenasDigitos = loginInput.replace(/\D/g, "");
      const usaCpf = apenasDigitos.length === 11;
      const condEmpresa = empresa_codigo ? "AND emp.codigo = ?" : "";
      const paramsEmpresa = empresa_codigo ? [String(empresa_codigo).trim().toLowerCase()] : [];

      try {
        [rows] = await pool.query(
          `SELECT u.* FROM usuarios u
           JOIN pessoas p ON p.id = u.pessoa_id
           LEFT JOIN empresas emp ON emp.id = u.empresa_id
           WHERE p.${usaCpf ? "cpf" : "matricula"} = ? ${condEmpresa}`,
          [usaCpf ? apenasDigitos : loginInput, ...paramsEmpresa]
        );
      } catch (error) {
        // Resiliente a migration pendente (tabela `pessoas` ainda não
        // existe neste ambiente) — mesmo padrão de cautela já usado no
        // resto deste arquivo (ex.: /ambientes acima).
        console.warn("[auth] login por CPF/matrícula indisponível:", error.message);
        rows = [];
      }

      if (rows.length > 1) {
        registrarTentativaFalha(emailNorm); registrarFalhaIp(req.ip);
        return res.status(409).json({
          message: "Encontramos mais de uma conta com esse CPF/matrícula. Selecione sua empresa para continuar.",
          precisa_selecionar_empresa: true,
        });
      }
    }

    // Melhoria: mensagem unificada pra "usuário não encontrado" e "senha
    // incorreta" — antes eram mensagens distintas, o que ajuda quem tenta
    // adivinhar e-mails cadastrados por tentativa e erro.
    if (!rows.length) {
      registrarTentativaFalha(emailNorm); registrarFalhaIp(req.ip);
      return res.status(401).json({ message: "E-mail, CPF/matrícula ou senha inválidos" });
    }

    const user = rows[0];

    if (Number(user.ativo) === 0) {
      return res.status(403).json({ message: "Usuário inativo" });
    }

    let senhaValida = false;

    try {
      senhaValida = await bcrypt.compare(senha, user.senha);
    } catch (_) {
      senhaValida = false;
    }

    // Código de primeiro acesso (21/10/2026): o hash guardado é o do código
    // sem hífen e em maiúsculas — aceita "k7m4-qx2r", "K7M4 QX2R" etc.
    if (!senhaValida && user.codigo_acesso) {
      try {
        senhaValida = await bcrypt.compare(canonico(senha), user.senha);
      } catch (_) {
        senhaValida = false;
      }
    }

    // Fallback: senha em texto plano (legado) → converte para hash
    if (!senhaValida && String(user.senha) === String(senha)) {
      senhaValida = true;
      const novoHash = await bcrypt.hash(senha, 10);
      await pool.query("UPDATE usuarios SET senha = ? WHERE id = ?", [novoHash, user.id]);
    }

    if (!senhaValida) {
      registrarTentativaFalha(emailNorm); registrarFalhaIp(req.ip);
      return res.status(401).json({ message: "E-mail ou senha inválidos" });
    }

    // Código vencido: a senha estava certa, então dizer o motivo não ajuda
    // ninguém a adivinhar nada — e evita a pessoa tentar de novo sem saber.
    if (user.codigo_acesso && user.codigo_acesso_expira && new Date(user.codigo_acesso_expira) < new Date()) {
      return res.status(403).json({
        message: "Seu código de primeiro acesso venceu. Peça um novo código ao seu coordenador ou instrutor.",
      });
    }

    limparTentativas(emailNorm);

    // Padrão de senha (14/11/2026): quem entrou com uma senha digitada fora do padrão passa a ter a troca obrigatória.
    // Não vale para o código de primeiro acesso (já exige troca) nem para quem já está com a troca pendente.
    if (!user.codigo_acesso && Number(user.troca_senha_obrigatoria || 0) !== 1 && !senhaDentroDoPadrao(senha)) {
      try {
        await pool.query("UPDATE usuarios SET troca_senha_obrigatoria = 1 WHERE id = ?", [user.id]);
        user.troca_senha_obrigatoria = 1;
        limparCacheConta(user.id);
      } catch (e) {
        console.warn("[auth] não foi possível marcar troca de senha obrigatória:", e.message);
      }
    }

    // Sprint 4: super_admin flag — se coluna não existir, cai no default 0
    const isSuperAdmin = Number(user.super_admin || 0) === 1;
    const perfilFinal  = isSuperAdmin ? "super_admin" : (user.perfil || "instrutor");

    // Fase "arquitetura multi-ambiente" (10/09/2026): se a tela de login
    // enviou uma empresa selecionada (empresa_codigo), confere que a conta
    // realmente pertence a ela — evita a confusão de "entrei errado no
    // ambiente da outra empresa" (o e-mail já é globalmente único, então
    // isso não é uma segunda camada de isolamento de dado, é clareza de UX:
    // erro específico em vez de um dashboard vazio/errado depois de logar).
    // Super admin nunca é bloqueado por isso (ele não pertence a uma
    // empresa específica, por design). Um código de empresa desconhecido ou
    // uma tabela/coluna ainda sem a migration aplicada nunca bloqueia login
    // — a checagem é só feita quando dá pra fazer com segurança.
    if (empresa_codigo && !isSuperAdmin) {
      try {
        const [empRows] = await pool.query(
          "SELECT id, nome FROM empresas WHERE codigo = ? LIMIT 1",
          [String(empresa_codigo).trim().toLowerCase()]
        );
        const empresaSelecionada = empRows[0];
        if (empresaSelecionada) {
          const empresaIdUsuario = user.empresa_id ?? null;
          if (empresaIdUsuario == null) {
            return res.status(403).json({
              message: "Sua conta ainda não está vinculada a nenhuma empresa. Contate o coordenador do seu ambiente.",
            });
          }
          if (Number(empresaIdUsuario) !== Number(empresaSelecionada.id)) {
            registrarTentativaFalha(emailNorm); registrarFalhaIp(req.ip);
            return res.status(403).json({
              message: `Este e-mail não pertence ao ambiente "${empresaSelecionada.nome}". Verifique se selecionou a empresa certa.`,
            });
          }
        }
      } catch (error) {
        console.warn("[auth] checagem de empresa_codigo ignorada:", error.message);
      }
    }

    const token = signToken({
      id:         user.id,
      nome:       user.nome,
      email:      user.email,
      perfil:     perfilFinal,
      cliente:    user.cliente || "",
      empresa_id: isSuperAdmin ? null : (user.empresa_id ?? null),
      super_admin: isSuperAdmin ? 1 : 0,
      pode_acessar_oceano_desenvolvimento: Number(user.pode_acessar_oceano_desenvolvimento || 0),
    });

    // Fase "arquitetura multi-ambiente" (10/09/2026, parte 2): a marca da
    // empresa (nome, cor, logo) volta junto do login pra o PortalShell
    // aplicar no resto do portal — antes só a tela de login usava isso (via
    // /auth/ambientes), então o menu/cabeçalho continuavam sempre com a
    // identidade padrão do Portal T&D, não importa de qual empresa a pessoa
    // era. Fica só na resposta do login (guardado junto do resto de "user"
    // no localStorage do front) — nunca no JWT, que não precisa carregar
    // dado de apresentação em toda requisição autenticada. Super admin não
    // pertence a uma empresa específica, então nunca tem branding próprio.
    let empresaBranding = null;
    if (!isSuperAdmin && user.empresa_id) {
      try {
        const [empRows] = await pool.query(
          "SELECT nome, cor_primaria, logo_url FROM empresas WHERE id = ? LIMIT 1",
          [user.empresa_id]
        );
        if (empRows[0]) {
          empresaBranding = {
            nome: empRows[0].nome || null,
            cor_primaria: empRows[0].cor_primaria || null,
            logo_url: empRows[0].logo_url || null,
          };
        }
      } catch (error) {
        // Resiliente a migration pendente (empresas.cor_primaria/logo_url) —
        // sem branding, o portal só usa a identidade padrão, como sempre fez.
        console.warn("[auth] não foi possível carregar marca da empresa:", error.message);
      }
    }

    // O5 etapa 1: só grava o cookie de sessão quando o front pede (usar_cookie). Sem o pedido, nada muda.
    // Etapa 2: quando a sessão vai em cookie, o token NÃO volta no corpo (o JavaScript da página nunca o enxerga).
    if (usar_cookie === true) sessaoCookie.gravar(res, token);

    return res.json({
      ...(usar_cookie === true ? {} : { token }),
      user: {
        id:         user.id,
        nome:       user.nome,
        email:      user.email,
        perfil:     perfilFinal,
        cliente:    user.cliente || "",
        empresa_id: isSuperAdmin ? null : (user.empresa_id ?? null),
        empresa:    empresaBranding,
        super_admin: isSuperAdmin ? 1 : 0,
        troca_senha_obrigatoria:             !!user.troca_senha_obrigatoria,
        pode_acessar_oceano_desenvolvimento: Number(user.pode_acessar_oceano_desenvolvimento || 0),
      },
    });
  } catch (error) {
    console.error("Erro no login:", error);
    return res.status(500).json({ message: "Erro ao realizar login"});
  }
});

/* ─── ALTERAR SENHA (primeiro acesso / forçada / configurações) ─────────── */
// Fix de segurança: antes esta rota era pública e aceitava qualquer e-mail
// no body, permitindo que qualquer pessoa trocasse a senha de qualquer
// usuário sem autenticação (account takeover). Agora exige token válido
// (authRequired) e nunca confia no e-mail vindo do body — o alvo é sempre
// o próprio usuário autenticado (req.user.id).
//
// Duas situações são aceitas:
//   1) Usuário informa "senhaAtual" (tela "Alterar senha" nas configurações)
//      → validada via bcrypt antes de trocar.
//   2) Usuário está em troca_senha_obrigatoria = 1 (primeiro acesso) e não
//      informa "senhaAtual" → permitido, pois ele já provou a senha
//      temporária ao fazer login (é isso que gerou o token usado aqui).
// O5 etapa 1: encerra a sessão em cookie (o JavaScript da página não consegue apagar um cookie httpOnly).
// Aberta de propósito: só apaga o cookie do próprio navegador e não toca em dado nenhum.
router.post("/sair", (req, res) => {
  sessaoCookie.limpar(res);
  return res.json({ ok: true });
});

router.post("/alterar-senha", authRequired, async (req, res) => {
  try {
    const { senhaAtual, novaSenha } = req.body || {};
    const userId = req.user?.id;

    if (!userId) {
      return res.status(401).json({ message: "Usuário não autenticado." });
    }
    if (!novaSenha) {
      return res.status(400).json({ message: "Informe a nova senha." });
    }
    {
      const erroSenha = validarSenha(novaSenha);
      if (erroSenha) return res.status(400).json({ message: erroSenha });
    }

    const [rows] = await pool.query("SELECT * FROM usuarios WHERE id = ? LIMIT 1", [userId]);
    if (!rows.length) {
      return res.status(404).json({ message: "Usuário não encontrado." });
    }
    const user = rows[0];
    const precisaTrocarSenha = Number(user.troca_senha_obrigatoria || 0) === 1;

    if (senhaAtual) {
      let senhaValida = false;
      try {
        senhaValida = await bcrypt.compare(senhaAtual, user.senha);
      } catch (_) {
        senhaValida = false;
      }
      // Fallback: senha em texto plano (legado)
      if (!senhaValida && String(user.senha) === String(senhaAtual)) {
        senhaValida = true;
      }
      if (!senhaValida) {
        return res.status(401).json({ message: "Senha atual incorreta." });
      }
    } else if (!precisaTrocarSenha) {
      return res.status(400).json({ message: "Informe a senha atual para alterá-la." });
    }

    const senhaHash = await bcrypt.hash(novaSenha, 10);
    await pool.query(
      "UPDATE usuarios SET senha = ?, troca_senha_obrigatoria = 0, codigo_acesso = NULL, codigo_acesso_expira = NULL WHERE id = ?",
      [senhaHash, userId]
    );
    limparCacheConta(userId);

    return res.json({ message: "Senha alterada com sucesso" });
  } catch (error) {
    console.error("Erro ao alterar senha:", error);
    return res.status(500).json({ message: "Erro ao alterar senha"});
  }
});

/* ─── ESQUECI MINHA SENHA ───────────────────────────────────────────────── */
// Sprint 3: gerava token de 1h e devolvia direto na resposta (só porque não
// havia SMTP ainda) — isso permitia qualquer um redefinir a senha de
// qualquer e-mail cadastrado sem nunca ter acesso à caixa de entrada dele
// (falha de segurança). Fase 2 (Sprint 4, pós-SMTP): o token agora só viaja
// por e-mail (via services/mailer.js) e NUNCA mais volta na resposta HTTP —
// nem mesmo em modo dev (SMTP não configurado), onde o mailer só loga no
// console do servidor.
router.post("/esqueci-senha", async (req, res) => {
  try {
    const { email } = req.body || {};

    if (!email) {
      return res.status(400).json({ ok: false, message: "Informe o e-mail cadastrado." });
    }

    // Resposta sempre genérica — evita enumeração de e-mails cadastrados,
    // esteja o e-mail cadastrado ou não.
    const respostaGenerica = {
      ok: true,
      message: "Se o e-mail informado estiver cadastrado, enviaremos um link de redefinição de senha.",
    };

    const emailNorm = email.trim().toLowerCase();
    if (excedeuLimiteEsqueciSenha(emailNorm)) {
      console.warn(`[esqueci-senha] limite de tentativas excedido para ${emailNorm}`);
      return res.json(respostaGenerica);
    }

    const [rows] = await pool.query(
      "SELECT id, nome, email FROM usuarios WHERE LOWER(email) = LOWER(?) AND ativo = 1 LIMIT 1",
      [email.trim()]
    );

    if (!rows.length) {
      return res.json(respostaGenerica);
    }

    const user   = rows[0];
    const token  = crypto.randomBytes(32).toString("hex");
    const expira = new Date(Date.now() + 60 * 60 * 1000); // 1h

    // Invalida tokens anteriores não utilizados
    await pool.query(
      "UPDATE password_reset_tokens SET usado = 1 WHERE usuario_id = ? AND usado = 0",
      [user.id]
    );
    await pool.query(
      "INSERT INTO password_reset_tokens (usuario_id, token, expira_em) VALUES (?, ?, ?)",
      [user.id, token, expira]
    );

    const frontendUrl = (process.env.FRONTEND_URL || "http://localhost:3001").replace(/\/$/, "");
    const link = `${frontendUrl}/redefinir-senha?token=${token}`;

    await sendMail({
      to: user.email,
      subject: "Redefinição de senha — Portal T&D",
      text:
        `Olá, ${user.nome}.\n\n` +
        `Recebemos uma solicitação para redefinir sua senha no Portal T&D.\n\n` +
        `Acesse o link abaixo para criar uma nova senha (válido por 1 hora):\n${link}\n\n` +
        `Se você não solicitou isso, ignore este e-mail — sua senha permanece a mesma.`,
      html: `
        <p>Olá, ${user.nome}.</p>
        <p>Recebemos uma solicitação para redefinir sua senha no <strong>Portal T&amp;D</strong>.</p>
        <p>
          <a href="${link}" style="background:#D97706;color:#fff;padding:10px 18px;border-radius:8px;text-decoration:none;font-weight:700;display:inline-block;">
            Redefinir minha senha
          </a>
        </p>
        <p>Ou copie e cole este link no navegador (válido por 1 hora):<br>${link}</p>
        <p style="color:#64748b;font-size:13px;">Se você não solicitou isso, ignore este e-mail — sua senha permanece a mesma.</p>
      `,
    });

    return res.json(respostaGenerica);
  } catch (error) {
    console.error("Erro em esqueci-senha:", error);
    return res.status(500).json({ ok: false, message: "Erro ao processar solicitação." });
  }
});

/* ─── REDEFINIR SENHA (via token) ───────────────────────────────────────── */
router.post("/redefinir-senha", async (req, res) => {
  try {
    const { token, nova_senha } = req.body || {};

    if (!token || !nova_senha) {
      return res.status(400).json({ ok: false, message: "Token e nova senha são obrigatórios." });
    }
    {
      const erroSenha = validarSenha(nova_senha);
      if (erroSenha) return res.status(400).json({ ok: false, message: erroSenha });
    }

    const [rows] = await pool.query(
      `SELECT prt.id, prt.usuario_id
       FROM password_reset_tokens prt
       WHERE prt.token = ? AND prt.usado = 0 AND prt.expira_em > NOW()
       LIMIT 1`,
      [token]
    );

    if (!rows.length) {
      return res.status(400).json({ ok: false, message: "Token inválido ou expirado." });
    }

    const record   = rows[0];
    const novoHash = await bcrypt.hash(nova_senha, 10);

    await pool.query(
      "UPDATE usuarios SET senha = ?, troca_senha_obrigatoria = 0, codigo_acesso = NULL, codigo_acesso_expira = NULL WHERE id = ?",
      [novoHash, record.usuario_id]
    );
    limparCacheConta(record.usuario_id);
    await pool.query(
      "UPDATE password_reset_tokens SET usado = 1 WHERE id = ?",
      [record.id]
    );

    return res.json({ ok: true, message: "Senha redefinida. Faça login com a nova senha." });
  } catch (error) {
    console.error("Erro em redefinir-senha:", error);
    return res.status(500).json({ ok: false, message: "Erro ao redefinir senha." });
  }
});

module.exports = router;
