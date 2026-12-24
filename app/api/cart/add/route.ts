import { NextResponse } from "next/server";

import {
  cartInclude,
  buildInitialSelectedItems,
  getCartProductUnitPrice,
  getCurrentCart,
  normalizeCartAudience,
  serializeCart,
  setCartSessionCookie,
} from "@/lib/cart";
import { getDisponibilidade } from "@/lib/estoque-service";
import { prisma } from "@/lib/db";
import { getProdutoComboItens } from "@/lib/produtos";
import { CartQuantityValidationError, validateCartItemQuantities } from "@/lib/cart-quantity";

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as { productId?: string; quantity?: number; requestedUnits?: number; audience?: string };
    const audience = normalizeCartAudience(body.audience);
    const productId = String(body.productId || "").trim();
    const quantity = body.quantity ?? 1;

    if (!productId) {
      return NextResponse.json({ error: "Produto inválido." }, { status: 400 });
    }

    const product = await prisma.produto.findFirst({
      where: { id: productId, ativo: true, ...(audience === "CONFEITEIRA" ? { ativoConfeiteira: true } : {}) },
      select: {
        id: true,
        preco: true,
        precoConfeiteira: true,
        quantidadeMinimaConfeiteira: true,
        emPromocao: true,
        descontoPercentual: true,
        categoria: true,
        comboItens: true,
        saboresSugeridos: true,
        precisaSelecaoDeTipos: true,
        totalUnidades: true,
        maxTiposSalgado: true,
        productType: { select: { minQuantity: true, allowsMultiple: true } },
      },
    });

    if (!product) {
      return NextResponse.json({ error: "Produto não encontrado." }, { status: 404 });
    }

    const { cart, isNew, sessionId } = await getCurrentCart(audience);
    const disponibilidade = await getDisponibilidade();
    const { unavailableFlavors } = disponibilidade;
    const unitPrice = getCartProductUnitPrice(product, audience);
    const quantities = validateCartItemQuantities({
      product,
      audience,
      quantity,
      requestedUnits: body.requestedUnits,
      selectedItems: buildInitialSelectedItems(product),
      requireCompleteSelection: false,
      unavailableFlavors,
    });

    const cartItem = await prisma.cartItem.upsert({
      where: {
        cartId_productId: {
          cartId: cart.id,
          productId: product.id,
        },
      },
      update: {
        quantity: quantities.usesMinimumQuantity ? 1 : { increment: quantities.quantity },
        requestedUnits: quantities.usesMinimumQuantity ? quantities.requestedUnits : undefined,
        unitPrice,
      },
      create: {
        cartId: cart.id,
        productId: product.id,
        quantity: quantities.quantity,
        requestedUnits: quantities.usesMinimumQuantity ? quantities.requestedUnits : null,
        unitPrice,
        selectedItems: buildInitialSelectedItems(product),
      },
    });

    const comboItens = getProdutoComboItens(product);
    if (String(product.categoria) === "COMBO" && comboItens.length > 0) {
      await prisma.cartItem.update({
        where: { id: cartItem.id },
        data: {
          selectedItems: comboItens.map((item) => ({
            tipo: item.nome,
            quantidade: item.quantidade * cartItem.quantity,
          })),
        },
      });
    }

    const updated = await prisma.cart.findUniqueOrThrow({
      where: { id: cart.id },
      include: cartInclude,
    });

    const response = NextResponse.json(serializeCart(updated, audience, disponibilidade), { status: 201 });

    if (isNew) {
      setCartSessionCookie(response, sessionId, audience);
    }

    return response;
  } catch (error) {
    console.error("POST /api/cart/add error", error);
    if (error instanceof CartQuantityValidationError) {
      return NextResponse.json({ error: error.message, details: error.details }, { status: 400 });
    }
    return NextResponse.json({ error: "Erro ao adicionar ao carrinho." }, { status: 500 });
  }
}
