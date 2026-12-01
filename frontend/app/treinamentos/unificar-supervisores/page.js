"use client";

import UnificarSupervisores from "../../../components/UnificarSupervisores";

// Módulo de Treinamentos: o coordenador unifica os supervisores do próprio ambiente (o Super Admin vê todos).
const PERFIS = ["coordenador", "super_admin"];
export default function Page() {
  return <UnificarSupervisores api="/treinamentos/unificar-supervisores" perfis={PERFIS} voltarHref="/treinamentos" voltarRotulo="← Voltar às turmas" />;
}
