/**
 * nomesPessoas.js — comparação de nomes digitados à mão (01/12/2026).
 * "Âmilis" e "Amilis", "Zainá" e "Zaina", "Ana  Souza" e "ana souza" são a MESMA pessoa; a chave abaixo
 * ignora acento, maiúscula/minúscula e espaços repetidos para reconhecer isso.
 */
function limparEspacos(s) {
  return String(s ?? "").replace(/\s+/g, " ").trim();
}

function chaveNome(s) {
  return limparEspacos(s).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

function qtdAcentos(s) {
  return (String(s ?? "").normalize("NFD").match(/[̀-ͯ]/g) || []).length;
}

/**
 * Entre variantes [{ texto, total }], escolhe a mais provável de ser a correta:
 * a que tem mais acentos (em português, a grafia certa costuma ser a acentuada), depois a mais usada, depois a ordem alfabética.
 */
function escolherMelhorVariante(variantes) {
  return [...variantes].sort((a, b) =>
    qtdAcentos(b.texto) - qtdAcentos(a.texto) ||
    (b.total || 0) - (a.total || 0) ||
    String(a.texto).localeCompare(String(b.texto), "pt-BR")
  )[0];
}

module.exports = { limparEspacos, chaveNome, qtdAcentos, escolherMelhorVariante };
