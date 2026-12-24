import { NextResponse } from "next/server";
import { z } from "zod";

import { isManhiaRequestAuthenticated } from "@/lib/admin-auth";
import { carregarPedidoPainel } from "@/lib/painel/pedidos";
import { marcarSegundaMetade } from "@/lib/saldo-service";

const schema = z.object({ paga: z.boolean() });

/** Marca (ou desmarca) a segunda metade como recebida por fora. Não envia mensagem a ninguém. */
export async function PATCH(req: Request, context: { params: Promise<{ id: string }> }) {
  if (!isManhiaRequestAuthenticated(req)) {
    return NextResponse.json({ error: "Não autorizado." }, { status: 401 });
  }

  try {
    const { id } = await context.params;
    const { paga } = schema.parse(await req.json());
    await marcarSegundaMetade({ id, tabela: "Pedido" }, paga);
    return NextResponse.json(await carregarPedidoPainel(`s:${id}`));
  } catch (error) {
    console.error("PATCH /api/manhia/pedidos/[id]/segunda-metade error", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Erro ao marcar a segunda metade." },
      { status: 400 },
    );
  }
}
