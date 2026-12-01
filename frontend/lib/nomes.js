// Nomes digitados à mão: "Âmilis" e "Amilis", "Zainá" e "Zaina" são o mesmo nome.
// Os filtros usam estas funções para não repetir opções e para casar ignorando acento/maiúscula.
export function chaveNome(s) {
  return String(s ?? "").replace(/\s+/g, " ").trim().normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

export function mesmoNome(a, b) {
  return chaveNome(a) === chaveNome(b);
}

function qtdAcentos(s) {
  return (String(s ?? "").normalize("NFD").match(/[̀-ͯ]/g) || []).length;
}

// Lista de opções sem repetir o mesmo nome com grafia diferente; fica a grafia com mais acentos.
export function opcoesUnicas(valores) {
  const grupos = new Map();
  for (const v of valores || []) {
    const t = String(v ?? "").replace(/\s+/g, " ").trim();
    if (!t) continue;
    const k = chaveNome(t);
    const atual = grupos.get(k);
    if (!atual || qtdAcentos(t) > qtdAcentos(atual)) grupos.set(k, t);
  }
  return [...grupos.values()].sort((a, b) => a.localeCompare(b, "pt-BR"));
}
