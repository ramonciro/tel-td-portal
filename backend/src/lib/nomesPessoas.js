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

/**
 * Lista de opções de filtro sem repetir o "mesmo nome com grafia diferente".
 * add(texto) vai juntando; lista() devolve uma opção por pessoa/coisa, com a melhor grafia, em ordem alfabética.
 */
function criarOpcoes() {
  const grupos = new Map(); // chave -> Map(texto -> total)
  return {
    add(texto) {
      const limpo = limparEspacos(texto);
      if (!limpo) return;
      const k = chaveNome(limpo);
      if (!grupos.has(k)) grupos.set(k, new Map());
      const g = grupos.get(k);
      g.set(limpo, (g.get(limpo) || 0) + 1);
    },
    lista() {
      return [...grupos.values()]
        .map((g) => escolherMelhorVariante([...g].map(([texto, total]) => ({ texto, total }))).texto)
        .sort((a, b) => a.localeCompare(b, "pt-BR"));
    },
  };
}

/** Escolhe o rótulo a exibir quando duas grafias caem no mesmo grupo (fica a com mais acentos). */
function melhorRotulo(atual, novo) {
  if (!atual) return novo;
  return qtdAcentos(novo) > qtdAcentos(atual) ? novo : atual;
}

module.exports = { limparEspacos, chaveNome, qtdAcentos, escolherMelhorVariante, criarOpcoes, melhorRotulo };
