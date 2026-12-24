import { after, NextResponse } from "next/server";

import { isManhiaRequestAuthenticated } from "@/lib/admin-auth";
import { processarPendenciasDoPainel } from "@/lib/painel/pendencias";
import { carregarPedidosPainel, novoCursor } from "@/lib/painel/pedidos";

export async function GET(req: Request) {
  if (!isManhiaRequestAuthenticated(req)) {
    return NextResponse.json({ error: "Não autorizado." }, { status: 401 });
  }

  try {
    const cursor = novoCursor();
    const desdeTexto = new URL(req.url).searchParams.get("desde");
    const desde = desdeTexto ? new Date(desdeTexto) : undefined;
    const pedidos = await carregarPedidosPainel(desde && !Number.isNaN(desde.getTime()) ? desde : undefined);

    // Avisos e cobranças pendentes rodam depois da resposta: o painel não espera por eles.
    after(processarPendenciasDoPainel);
    return NextResponse.json({ cursor, pedidos });
  } catch (error) {
    console.error("GET /api/manhia/pedidos error", error);
    return NextResponse.json({ error: "Não foi possível carregar os pedidos." }, { status: 500 });
  }
}
