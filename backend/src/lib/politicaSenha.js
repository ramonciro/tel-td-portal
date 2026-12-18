/**
 * Padrão de senha do Portal (14/11/2026, decisão do Ramon: "manter uma senha mínima padrão" para todos).
 * Regra: de 8 a 72 caracteres, com pelo menos uma letra e um número.
 * (72 = limite do bcrypt: o que passa disso seria ignorado em silêncio.)
 *
 * Os usuários que já existem não são alterados em lote: no login, quem entrou com uma senha fora do padrão passa a ter a
 * troca obrigatória (troca_senha_obrigatoria = 1) — é o único momento em que a senha digitada é conhecida, já que o banco
 * só guarda o hash. Códigos de primeiro acesso e senhas geradas pelo sistema já exigem a troca no primeiro login.
 */
const MIN = 8;
const MAX = 72;
const MENSAGEM = `A senha deve ter de ${MIN} a ${MAX} caracteres, com pelo menos uma letra e um número.`;
const MENSAGEM_CONHECIDA = "Essa senha é conhecida por muita gente (era a senha inicial antiga do Portal). Escolha outra, só sua.";

// Senhas iniciais antigas, compartilhadas entre muitas contas (17/12/2026). Passam no formato (letra + número, 8+), mas
// qualquer pessoa que já recebeu uma conta sabe qual é: não valem como senha, e quem ainda entra com ela é obrigado a trocar.
const SENHAS_CONHECIDAS = ["portal@2026"];
const senhaConhecida = (senha) => SENHAS_CONHECIDAS.includes(String(senha || "").trim().toLowerCase());

/** Devolve null se a senha está dentro do padrão; senão a mensagem para mostrar ao usuário. */
function validarSenha(senha) {
  const s = typeof senha === "string" ? senha : "";
  if (senhaConhecida(s)) return MENSAGEM_CONHECIDA;
  if (s.length < MIN || s.length > MAX) return MENSAGEM;
  if (!/[A-Za-zÀ-ÿ]/.test(s) || !/\d/.test(s)) return MENSAGEM;
  return null;
}

const senhaDentroDoPadrao = (senha) => validarSenha(senha) === null;

module.exports = { validarSenha, senhaDentroDoPadrao, senhaConhecida, MIN, MAX, MENSAGEM };
