// R&S — "Turma em treinamento" digitada pelo próprio R&S na RP (16/12/2026).
// Nem todos os sites usam o portal, então estes números NÃO vêm de outros módulos: o R&S preenche.
//   hcs_1o_dia  = HCS que compareceram no 1º dia da Av. Técnica
//   hcs_em_sala = HCS em sala (em treinamento) agora
//   turma_status / turma_obs = situação da turma e uma observação livre
// NULL = ainda não preenchido (a tela mostra "—", nunca 0 de mentira).
module.exports = {
  descricao: "rps: hcs_1o_dia, hcs_em_sala, turma_status e turma_obs (preenchidos pelo R&S)",
  async up({ pool }) {
    const [cols] = await pool.query(
      `SELECT COLUMN_NAME AS nome FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'rps'`
    );
    const tem = new Set(cols.map((c) => c.nome));
    const novas = [
      ["hcs_1o_dia", "INT NULL"],
      ["hcs_em_sala", "INT NULL"],
      ["turma_status", "VARCHAR(30) NULL"],
      ["turma_obs", "VARCHAR(500) NULL"],
    ];
    for (const [nome, def] of novas) {
      if (!tem.has(nome)) await pool.query(`ALTER TABLE rps ADD COLUMN ${nome} ${def}`);
    }
  },
};
