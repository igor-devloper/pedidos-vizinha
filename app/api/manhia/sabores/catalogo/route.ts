import { NextResponse } from "next/server";
import { z } from "zod";

import { isManhiaRequestAuthenticated } from "@/lib/admin-auth";
import { carregarConfiguracoesPainel, carregarProdutosPainel } from "@/lib/painel/cadastros";
import { PREPAROS, type SaborCatalogo } from "@/lib/sabores-catalogo";
import { AVISO_MIGRACAO, excluirSabor, faltaMigracao, juntarSabor, SaborError, salvarSabor } from "@/lib/sabores-service";

// Catálogo de salgados: um nome oficial por salgado. Mudar aqui atualiza os produtos e a lista de esgotados.

const salvarSchema = z.object({
  id: z.string().nullish(),
  nome: z.string(),
  preparo: z.enum(PREPAROS),
  apelidos: z.array(z.string()).max(40),
});
const juntarSchema = z.object({ nome: z.string().min(1), destino: z.string().min(1) });
const excluirSchema = z.object({ id: z.string().min(1) });

async function responder(req: Request, operacao: (corpo: unknown) => Promise<SaborCatalogo[]>) {
  if (!isManhiaRequestAuthenticated(req)) {
    return NextResponse.json({ error: "Não autorizado." }, { status: 401 });
  }
  try {
    const catalogo = await operacao(await req.json().catch(() => null));
    const [produtos, { esgotados }] = await Promise.all([carregarProdutosPainel(), carregarConfiguracoesPainel()]);
    return NextResponse.json({ catalogo, produtos, esgotados });
  } catch (error) {
    if (faltaMigracao(error)) return NextResponse.json({ error: AVISO_MIGRACAO }, { status: 503 });
    if (error instanceof SaborError) return NextResponse.json({ error: error.message }, { status: 400 });
    if (error instanceof z.ZodError) return NextResponse.json({ error: "Dados inválidos." }, { status: 400 });
    console.error(`${req.method} /api/manhia/sabores/catalogo error`, error);
    return NextResponse.json({ error: "Não foi possível salvar o salgado." }, { status: 500 });
  }
}

export const PUT = (req: Request) =>
  responder(req, (corpo) => {
    const { id, ...dados } = salvarSchema.parse(corpo);
    return salvarSabor(id ?? null, dados);
  });

export const POST = (req: Request) =>
  responder(req, (corpo) => {
    const { nome, destino } = juntarSchema.parse(corpo);
    return juntarSabor(nome, destino);
  });

export const DELETE = (req: Request) => responder(req, (corpo) => excluirSabor(excluirSchema.parse(corpo).id));
