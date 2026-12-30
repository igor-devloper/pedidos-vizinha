import { NextResponse } from "next/server";

import { isManhiaRequestAuthenticated } from "@/lib/admin-auth";
import { ErroProvisao, registrarTransferenciaManual } from "@/lib/provisao/envio";

/** "Já transferi": registra uma transferência feita por fora. */
export async function POST(req: Request) {
  if (!isManhiaRequestAuthenticated(req)) return NextResponse.json({ error: "Não autorizado." }, { status: 401 });
  try {
    const envio = await registrarTransferenciaManual();
    return NextResponse.json({ valor: Number(envio.valor) });
  } catch (error) {
    if (error instanceof ErroProvisao) return NextResponse.json({ error: error.message }, { status: 400 });
    console.error("POST /api/manhia/provisoes error", error);
    return NextResponse.json({ error: "Não foi possível registrar a transferência." }, { status: 500 });
  }
}
