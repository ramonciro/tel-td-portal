// Isolamento de ESCRITA entre ambientes com a sessão em cookie httpOnly (com Origin de site permitido nos métodos que alteram dados).
// Mesmo teste de isolamento-escrita.test.js, identificando-se pelo cookie td_sessao.
process.env.ISOLAMENTO_VIA = "cookie";
require("./isolamento-escrita.test.js");
