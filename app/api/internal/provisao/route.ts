import { NextResponse } from "next/server";

import { hasValidInternalAuthorization } from "@/lib/internal-auth";
import { rodadaDaProvisao } from "@/lib/provisao/envio";

export const maxDuration = 60;

/** O bot chama a cada 2 minutos. Aqui se decide se há Pix da provisão para enviar ou conferir. */
export async function POST(request: Request) {
  if (!hasValidInternalAuthorization(request)) return NextResponse.json({ error: "Não autorizado." }, { status: 401 });
  try {
    await rodadaDaProvisao();
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("Rodada da provisão falhou", error);
    return NextResponse.json({ error: "Rodada da provisão falhou." }, { status: 500 });
  }
}
