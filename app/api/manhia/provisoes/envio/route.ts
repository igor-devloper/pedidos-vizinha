import { NextResponse } from "next/server";

import { isManhiaRequestAuthenticated } from "@/lib/admin-auth";
import { desligar, exigirSenha, ligar, salvarConfig, situacaoDaProvisao } from "@/lib/provisao/config";
import { enviarProvisao, ErroProvisao, resolverEnvio } from "@/lib/provisao/envio";

export const maxDuration = 60;

export async function GET(req: Request) {
  if (!isManhiaRequestAuthenticated(req)) return NextResponse.json({ error: "Não autorizado." }, { status: 401 });
  return NextResponse.json(await situacaoDaProvisao());
}

export async function POST(req: Request) {
  if (!isManhiaRequestAuthenticated(req)) return NextResponse.json({ error: "Não autorizado." }, { status: 401 });
  const body = ((await req.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  try {
    // Desligar é a única ação sem a senha da provisão: parar o envio tem que ser fácil.
    if (body.acao !== "desligar") await exigirSenha(body.senha);
    switch (body.acao) {
      case "salvar":
        await salvarConfig(body);
        break;
      case "ligar":
        await ligar();
        break;
      case "desligar":
        await desligar();
        break;
      case "testar":
        await enviarProvisao("TESTE");
        break;
      case "enviar":
        await enviarProvisao("PAINEL");
        break;
      case "resolver":
        if (typeof body.saiu !== "boolean") throw new ErroProvisao("Diga se o Pix saiu ou não.");
        await resolverEnvio(String(body.id), body.saiu);
        break;
      default:
        throw new ErroProvisao("Ação desconhecida.");
    }
    return NextResponse.json(await situacaoDaProvisao());
  } catch (error) {
    if (error instanceof ErroProvisao) return NextResponse.json({ error: error.message }, { status: 400 });
    console.error("POST /api/manhia/provisoes/envio error", error);
    return NextResponse.json({ error: "Não deu certo. Atualize a página e confira o histórico antes de tentar de novo." }, { status: 500 });
  }
}
