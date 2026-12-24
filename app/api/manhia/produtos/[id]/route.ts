import { NextResponse } from "next/server";
import { Prisma } from "@prisma/client";

import { isValidManhiaSessionToken, MANHIA_COOKIE_NAME } from "@/lib/admin-auth";
import { prisma } from "@/lib/db";
import { PRODUTO_DO_PAINEL, produtoParaPainel, tipoParaMinimo } from "@/lib/painel/cadastros";
import { slugify } from "@/lib/pedidos";
import { type ProdutoPayloadInput, validateProdutoPayload } from "@/lib/produtos";

function getToken(req: Request) {
  return (
    req.headers.get("cookie")
      ?.split(";")
      .map((item) => item.trim())
      .find((item) => item.startsWith(`${MANHIA_COOKIE_NAME}=`))
      ?.split("=")[1] || ""
  );
}

function unauthorizedResponse() {
  return NextResponse.json({ error: "Não autorizado." }, { status: 401 });
}

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  if (!isValidManhiaSessionToken(getToken(req))) {
    return unauthorizedResponse();
  }

  try {
    const { id } = await context.params;
    const body = (await req.json()) as ProdutoPayloadInput;
    // Sem foto nova no envio, a foto atual e mantida.
    const validation = validateProdutoPayload(body, { imagemOpcional: true });

    if ("error" in validation) {
      return NextResponse.json({ error: validation.error }, { status: 400 });
    }

    const slugBase = slugify(validation.data.nome);
    const existing = await prisma.produto.findUnique({
      where: { slug: slugBase },
      select: { id: true },
    });

    const produto = await prisma.produto.update({
      where: { id },
      data: {
        ...validation.data,
        ...(Number(body.minimoPorPedido) > 0
          ? { productTypeId: await tipoParaMinimo(Math.floor(Number(body.minimoPorPedido)), validation.data.productTypeId) }
          : {}),
        slug:
          existing && existing.id !== id
            ? `${slugBase}-${Date.now().toString(36)}`
            : slugBase,
      } as never,
      ...PRODUTO_DO_PAINEL,
    });

    return NextResponse.json(produtoParaPainel(produto));
  } catch (error) {
    console.error("PATCH /api/manhia/produtos/[id] error", error);
    return NextResponse.json({ error: "Erro ao atualizar produto." }, { status: 500 });
  }
}

export async function DELETE(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  if (!isValidManhiaSessionToken(getToken(req))) {
    return unauthorizedResponse();
  }

  try {
    const { id } = await context.params;

    // Os pedidos ficam: guardam nome, preço e sabores próprios e só perdem o vínculo com o produto.
    await prisma.$transaction([
      prisma.produto.delete({ where: { id }, select: { id: true } }),
      prisma.storeSettings.updateMany({ where: { featuredProductId: id }, data: { featuredProductId: null } }),
    ]);

    return NextResponse.json({ ok: true, mode: "deleted" });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2003") {
      try {
        const { id } = await context.params;
        // Banco ainda sem a migração que solta o produto dos pedidos: tira de venda em vez de excluir.
        await prisma.produto.update({ where: { id }, data: { ativo: false }, select: { id: true } });
        return NextResponse.json({ ok: true, mode: "deactivated" });
      } catch (fallbackError) {
        console.error("DELETE /api/manhia/produtos/[id] deactivate error", fallbackError);
      }
    }
    console.error("DELETE /api/manhia/produtos/[id] error", error);
    return NextResponse.json({ error: "Erro ao excluir produto." }, { status: 500 });
  }
}
