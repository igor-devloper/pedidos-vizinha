import { cookies } from "next/headers";
import { randomUUID } from "crypto";
import { Prisma } from "@prisma/client";

import { prisma } from "@/lib/db";
import { calculateDiscountedSubtotal } from "@/lib/descontos";
import { productImageUrl } from "@/lib/product-image";
import { getProdutoComboItens } from "@/lib/produtos";
import type { Disponibilidade } from "@/lib/estoque-service";
import { flavorKey, filterAvailableFlavors, selectedUnavailableFlavors, comboMissingFlavors } from "@/lib/flavor-availability";
import { normalizeSaboresList } from "@/lib/sabores";
import {
  normalizeCartSelectedItemsCanonical,
  validateCartItemQuantities,
} from "@/lib/cart-quantity";

export const CART_SESSION_COOKIE = "vizinha_cart_session";
export type CartAudience = "VIZINHA" | "CONFEITEIRA";

export function normalizeCartAudience(value: unknown): CartAudience {
  return value === "CONFEITEIRA" ? "CONFEITEIRA" : "VIZINHA";
}

export const cartInclude = {
  items: {
    orderBy: { createdAt: "asc" as const },
    include: {
      product: {
        omit: { imagemBase64: true },
        include: {
          productType: true,
        },
      },
    },
  },
} satisfies Prisma.CartInclude;

export type CartWithItems = Prisma.CartGetPayload<{ include: typeof cartInclude }>;

export type CartSelectedItem = {
  tipo: string;
  quantidade: number;
};

export function normalizeCartSelectedItems(value: Prisma.JsonValue | unknown): CartSelectedItem[] {
  return normalizeCartSelectedItemsCanonical(value);
}

export function buildInitialSelectedItems(product: {
  categoria: unknown;
  comboItens?: unknown;
  saboresSugeridos?: string[];
  precisaSelecaoDeTipos?: boolean;
}) {
  if (product.precisaSelecaoDeTipos === false) return [];
  const comboItens = getProdutoComboItens(product as { comboItens?: unknown });

  if (String(product.categoria) === "COMBO" && comboItens.length > 0) {
    return comboItens.map((item) => ({
      tipo: item.nome,
      quantidade: item.quantidade,
    }));
  }

  return normalizeSaboresList(product.saboresSugeridos || [])
    .slice(0, 2)
    .map((tipo) => ({
      tipo,
      quantidade: 0,
    }));
}

export function getCartProductUnitPrice(product: {
  preco: Prisma.Decimal | number | string;
  precoConfeiteira?: Prisma.Decimal | number | string | null;
  emPromocao?: boolean | null;
  descontoPercentual?: Prisma.Decimal | number | string | null;
}, audience: CartAudience = "VIZINHA") {
  if (audience === "CONFEITEIRA" && product.precoConfeiteira != null) {
    return Number(Number(product.precoConfeiteira).toFixed(2));
  }
  const price = Number(product.preco);

  if (!product.emPromocao) {
    return Number(price.toFixed(2));
  }

  return calculateDiscountedSubtotal(price, Number(product.descontoPercentual || 0)).subtotal;
}

export async function getCartSessionId(audience: CartAudience = "VIZINHA") {
  const cookieStore = await cookies();
  const cookieName = audience === "CONFEITEIRA" ? `${CART_SESSION_COOKIE}_confeiteira` : CART_SESSION_COOKIE;
  const existing = cookieStore.get(cookieName)?.value;

  if (existing) {
    return { sessionId: existing, isNew: false };
  }

  return { sessionId: randomUUID(), isNew: true };
}

export function setCartSessionCookie(response: Response, sessionId: string, audience: CartAudience = "VIZINHA") {
  const cookieName = audience === "CONFEITEIRA" ? `${CART_SESSION_COOKIE}_confeiteira` : CART_SESSION_COOKIE;
  response.headers.append(
    "Set-Cookie",
    `${cookieName}=${sessionId}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${60 * 60 * 24 * 30}`
  );
}

export async function getOrCreateCart(sessionId: string) {
  return prisma.cart.upsert({
    where: { sessionId },
    update: {},
    create: { sessionId },
    include: cartInclude,
  });
}

export async function getCurrentCart(audience: CartAudience = "VIZINHA") {
  const { sessionId, isNew } = await getCartSessionId(audience);
  const cart = await getOrCreateCart(sessionId);

  return { sessionId, isNew, cart };
}

export function serializeCart(cart: CartWithItems, audience: CartAudience = "VIZINHA", disponibilidade?: Disponibilidade) {
  const { unavailableFlavors, limites } = disponibilidade ?? { unavailableFlavors: [], limites: null };
  const escolhidos = new Map(cart.items.map((item) => [item.id, normalizeCartSelectedItems(item.selectedItems)]));
  const items = cart.items.map((item) => {
    const quantities = validateCartItemQuantities({
      product: item.product,
      audience,
      quantity: item.quantity,
      requestedUnits: item.requestedUnits ?? undefined,
      selectedItems: item.selectedItems,
      requireCompleteSelection: false,
    });
    const unitPrice = getCartProductUnitPrice(item.product, audience);
    const requestedUnits = quantities.requestedUnits;
    const confectionerMinimum = item.product.quantidadeMinimaConfeiteira;
    const usesMinimumQuantity = quantities.usesMinimumQuantity;
    // O preco da confeiteira se refere ao lote minimo dela, que pode ser
    // diferente do total de unidades do cardapio comum.
    const pricingBaseUnits = audience === "CONFEITEIRA"
      ? confectionerMinimum ?? item.product.totalUnidades
      : item.product.totalUnidades;
    const subtotal = usesMinimumQuantity
      ? Number((unitPrice * (requestedUnits / pricingBaseUnits)).toFixed(2))
      : unitPrice * item.quantity;
    const comboItens = getProdutoComboItens(item.product as { comboItens?: unknown });

    // O mesmo salgado em outro item do carrinho também gasta o estoque.
    const noResto = (nome: string) =>
      [...escolhidos].reduce((soma, [id, itens]) =>
        id === item.id ? soma : soma + itens.reduce((parte, entry) => parte + (flavorKey(entry.tipo) === flavorKey(nome) ? entry.quantidade : 0), 0), 0);
    const livres = limites
      ? Object.fromEntries(
          [...new Set([...normalizeSaboresList(item.product.saboresSugeridos), ...quantities.selectedItems.map((entry) => entry.tipo)])]
            .map((nome) => [nome, Math.max(0, (limites[flavorKey(nome)] ?? 0) - noResto(nome))]),
        )
      : null;

    return {
      id: item.id,
      productId: item.productId,
      name: item.product.nome,
      slug: item.product.slug,
      type: item.product.productType?.name || String(item.product.categoria),
      category: String(item.product.categoria),
      quantity: item.quantity,
      requestedUnits,
      usesMinimumQuantity,
      minimumQuantity: quantities.minimumQuantity,
      minimumLeadHours: item.product.antecedenciaMinimaHoras,
      unitPrice,
      subtotal,
      image: productImageUrl(item.product),
      totalUnidades: item.product.totalUnidades,
      maxTiposSalgado: item.product.maxTiposSalgado,
      permitePagamentoParcial: item.product.permitePagamentoParcial,
      saboresSugeridos: filterAvailableFlavors(normalizeSaboresList(item.product.saboresSugeridos), unavailableFlavors),
      comboItens,
      precisaSelecaoDeTipos: item.product.precisaSelecaoDeTipos,
      selectedItems: quantities.selectedItems,
      /** Máximo de cada sabor neste item, com o estoque ligado. */
      livres,
      // Sabores que já estavam no carrinho e acabaram depois: a tela pede para trocar.
      soldOutFlavors: String(item.product.categoria) === "COMBO"
        ? comboMissingFlavors(item.product, unavailableFlavors)
        : selectedUnavailableFlavors(quantities.selectedItems, unavailableFlavors),
    };
  });

  return {
    id: cart.id,
    items,
    itemCount: items.reduce((sum, item) => sum + item.quantity, 0),
    totalAmount: items.reduce((sum, item) => sum + item.subtotal, 0),
  };
}
