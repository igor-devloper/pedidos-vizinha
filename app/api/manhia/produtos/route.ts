import { NextResponse } from "next/server";

import { isValidManhiaSessionToken, MANHIA_COOKIE_NAME } from "@/lib/admin-auth";
import { prisma } from "@/lib/db";
import { carregarProdutosPainel, PRODUTO_DO_PAINEL, produtoParaPainel, tipoParaMinimo } from "@/lib/painel/cadastros";
import { slugify } from "@/lib/pedidos";
import { type ProdutoPayloadInput, validateProdutoPayload } from "@/lib/produtos";

function unauthorizedResponse() {
  return NextResponse.json({ error: "Não autorizado." }, { status: 401 });
}

function getToken(req: Request) {
  return (
    req.headers.get("cookie")
      ?.split(";")
      .map((item) => item.trim())
      .find((item) => item.startsWith(`${MANHIA_COOKIE_NAME}=`))
      ?.split("=")[1] || ""
  );
}

export async function GET(req: Request) {
  if (!isValidManhiaSessionToken(getToken(req))) {
    return unauthorizedResponse();
  }

  try {
    return NextResponse.json(await carregarProdutosPainel());
  } catch (error) {
    console.error("GET /api/manhia/produtos error", error);
    return NextResponse.json({ error: "Erro ao carregar produtos." }, { status: 500 });
  }
}

export async function POST(req: Request) {
  if (!isValidManhiaSessionToken(getToken(req))) {
    return unauthorizedResponse();
  }

  try {
    const body = (await req.json()) as ProdutoPayloadInput;
    const validation = validateProdutoPayload(body);

    if ("error" in validation) {
      return NextResponse.json({ error: validation.error }, { status: 400 });
    }

    const slugBase = slugify(validation.data.nome);
    const existing = await prisma.produto.findUnique({
      where: { slug: slugBase },
      select: { id: true },
    });

    const produto = await prisma.produto.create({
      data: {
        ...validation.data,
        ...(Number(body.minimoPorPedido) > 0
          ? { productTypeId: await tipoParaMinimo(Math.floor(Number(body.minimoPorPedido)), validation.data.productTypeId) }
          : {}),
        slug: existing ? `${slugBase}-${Date.now().toString(36)}` : slugBase,
      } as never,
      ...PRODUTO_DO_PAINEL,
    });

    return NextResponse.json(produtoParaPainel(produto), { status: 201 });
  } catch (error) {
    console.error("POST /api/manhia/produtos error", error);
    return NextResponse.json({ error: "Erro ao criar produto." }, { status: 500 });
  }
}
