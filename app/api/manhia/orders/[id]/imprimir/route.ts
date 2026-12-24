import { NextResponse } from "next/server";

import { isManhiaRequestAuthenticated } from "@/lib/admin-auth";
import { printCartOrderReceipt } from "@/lib/cart-order-service";
import { carregarPedidoPainel } from "@/lib/painel/pedidos";

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  if (!isManhiaRequestAuthenticated(req)) {
    return NextResponse.json({ error: "Não autorizado." }, { status: 401 });
  }

  try {
    const { id } = await context.params;
    await printCartOrderReceipt(id);

    return NextResponse.json(await carregarPedidoPainel(`c:${id}`));
  } catch (error) {
    console.error("POST /api/manhia/orders/[id]/imprimir error", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Erro ao imprimir pedido do carrinho." },
      { status: 400 }
    );
  }
}
