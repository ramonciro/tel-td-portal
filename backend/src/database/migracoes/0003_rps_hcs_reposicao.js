// R&S — coluna "HC'S Reposição" na lista de RPs (17/12/2026): quantidade de HCs de reposição da RP, digitada pelo R&S,
// logo depois de "HC'S com TO". Número informativo: não entra nas regras de coerência dos demais.
module.exports = {
  descricao: "rps: hcs_reposicao (HCs de reposição, digitado pelo R&S)",
  async up({ pool }) {
    const [cols] = await pool.query(
      `SELECT COLUMN_NAME AS nome FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'rps'`
    );
    if (!cols.some((c) => c.nome === "hcs_reposicao")) {
      await pool.query("ALTER TABLE rps ADD COLUMN hcs_reposicao INT NOT NULL DEFAULT 0");
    }
  },
};
