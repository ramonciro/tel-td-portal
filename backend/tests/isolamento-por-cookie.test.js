// Isolamento entre ambientes (LEITURA) com a sessão em cookie httpOnly — o jeito que o navegador entra hoje (O5).
// Mesmo teste de isolamento-entre-ambientes.test.js, só que o token vai no cookie td_sessao em vez do cabeçalho Authorization.
// Nasceu do incidente de 04/12/2026: o clientMiddleware só lia o cabeçalho e quem entrava por cookie ficava sem ambiente.
process.env.ISOLAMENTO_VIA = "cookie";
require("./isolamento-entre-ambientes.test.js");
