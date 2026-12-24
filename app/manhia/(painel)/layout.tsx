import type { Metadata } from "next";
import { cookies } from "next/headers";
import { after } from "next/server";
import type { ReactNode } from "react";

import { ManhiaLoginForm } from "@/components/manhia-login-form";
import { CascaPainel } from "@/components/painel/casca";
import { PainelProvider } from "@/components/painel/painel-provider";
import { getManhiaPassword, isManhiaAuthenticated } from "@/lib/admin-auth";
import {
  carregarConfiguracoesPainel,
  carregarCuponsPainel,
  carregarProdutosPainel,
  carregarRotasPainel,
} from "@/lib/painel/cadastros";
import { processarPendenciasDoPainel } from "@/lib/painel/pendencias";
import { carregarPedidosPainel, novoCursor } from "@/lib/painel/pedidos";
import { getCatalogoSabores } from "@/lib/sabores-service";

export const metadata: Metadata = { title: "Painel da Vizinha" };
export const maxDuration = 60;

/** Moldura do painel: confere a senha e carrega os dados uma vez; as telas trocam sem recarregar. */
export default async function PainelLayout({ children }: { children: ReactNode }) {
  if (!(await isManhiaAuthenticated())) {
    return <ManhiaLoginForm isConfigured={Boolean(getManhiaPassword())} />;
  }

  const cursor = novoCursor();
  const [pedidos, produtos, cupons, catalogo, { configuracoes, esgotados }, rotas, biscoitos] = await Promise.all([
    carregarPedidosPainel(),
    carregarProdutosPainel(),
    carregarCuponsPainel(),
    getCatalogoSabores(),
    carregarConfiguracoesPainel(),
    carregarRotasPainel(),
    cookies(),
  ]);
  after(processarPendenciasDoPainel);

  return (
    <PainelProvider iniciais={{ cursor, pedidos, produtos, cupons, catalogo, esgotados, configuracoes, rotas }}>
      <CascaPainel menuAberto={biscoitos.get("sidebar_state")?.value !== "false"}>{children}</CascaPainel>
    </PainelProvider>
  );
}
