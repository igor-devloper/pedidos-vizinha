import { NextResponse } from "next/server";
import { z } from "zod";

import { isManhiaRequestAuthenticated } from "@/lib/admin-auth";
import { cancelarAvisoVagas, liberarAvisoVagas } from "@/lib/aviso-vagas";
import { carregarEstoque, salvarEstoque, type EstoquePainel } from "@/lib/estoque-service";
import { faltaMigracao } from "@/lib/sabores-service";

const diaSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Escolha a data.");
const salvarSchema = z.object({
  porEstoque: z.boolean(),
  ate: diaSchema,
  contagens: z.array(z.object({ nome: z.string().trim().min(1), quantidade: z.number().int().min(0).max(100_000).nullable() })).max(200),
});

async function responder(req: Request, operacao: () => Promise<EstoquePainel>) {
  if (!isManhiaRequestAuthenticated(req)) return NextResponse.json({ error: "Não autorizado." }, { status: 401 });
  try {
    return NextResponse.json(await operacao());
  } catch (error) {
    if (faltaMigracao(error)) {
      return NextResponse.json({ error: "Falta atualizar o banco para usar o estoque (migração 20261224130000_controle_estoque)." }, { status: 503 });
    }
    if (error instanceof z.ZodError) return NextResponse.json({ error: error.issues[0]?.message ?? "Dados inválidos." }, { status: 400 });
    console.error(`${req.method} /api/manhia/estoque error`, error);
    return NextResponse.json({ error: "Não foi possível carregar o estoque." }, { status: 500 });
  }
}

export const GET = (req: Request) =>
  responder(req, async () => {
    const ate = new URL(req.url).searchParams.get("ate");
    return carregarEstoque(ate ? diaSchema.parse(ate) : undefined);
  });

export const PUT = (req: Request) =>
  responder(req, async () => {
    const dados = salvarSchema.parse(await req.json().catch(() => null));
    const estoque = await salvarEstoque(dados);
    // Só uma contagem nova libera os avisos; trocar a data ou o modo não.
    if (!estoque.aviso || !dados.porEstoque || !dados.contagens.length) return estoque;
    await liberarAvisoVagas();
    return carregarEstoque();
  });

/** Cancela o aviso de vagas aos clientes. O que já saiu não volta. */
export const DELETE = (req: Request) =>
  responder(req, async () => {
    await cancelarAvisoVagas();
    return carregarEstoque();
  });
