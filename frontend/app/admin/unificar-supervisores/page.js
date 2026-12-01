"use client";

import UnificarSupervisores from "../../../components/UnificarSupervisores";

// Painel Admin: só o Super Admin, todos os ambientes. O coordenador usa a mesma ferramenta em Treinamentos.
const PERFIS = ["super_admin"];
export default function Page() {
  return <UnificarSupervisores api="/admin/unificar-supervisores" perfis={PERFIS} voltarHref="/admin" voltarRotulo="← Voltar ao painel" />;
}
