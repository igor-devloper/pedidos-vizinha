import { NextResponse } from "next/server";
import { randomUUID } from "crypto";
import { MetodoPagamento, OrderStatus, PedidoStatus, Prisma } from "@prisma/client";

import {
  getCartProductUnitPrice,
  getCurrentCart,
  normalizeCartAudience,
  serializeCart,
  setCartSessionCookie,
} from "@/lib/cart";
import { getBairrosDeEntrega, getFullStoreStatus, isSameBusinessDate } from "@/lib/business-hours";
import { comboMissingFlavors, flavorSoldOutMessage, selectedUnavailableFlavors } from "@/lib/flavor-availability";
import { prisma } from "@/lib/db";
import { EstoqueError } from "@/lib/estoque";
import { getDisponibilidade, reservarEstoque } from "@/lib/estoque-service";
import { recordOrderEvent } from "@/lib/order-audit";
import {
  calculatePaymentAmounts,
  validateDeliveryDate,
} from "@/lib/pedidos";
import { getDeliveryFee, mensagemForaDaArea, type FulfillmentType } from "@/lib/delivery";
import { CartQuantityValidationError, validateCartItemQuantities } from "@/lib/cart-quantity";

function parseLocalScheduledAt(value?: string) {
  if (!value) return null;

  // O datetime-local do front vem como "YYYY-MM-DDTHH:mm".
  // Para o banco manter exatamente o horário escolhido, salvamos esse horário
  // como UTC "fixo", sem aplicar conversão de fuso (+3h).
  const match = value.match(
    /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?/,
  );

  if (!match) {
    const fallback = new Date(value);
    return Number.isNaN(fallback.getTime()) ? null : fallback;
  }

  const [, year, month, day, hour, minute, second = "00"] = match;
  const date = new Date(
    Date.UTC(
      Number(year),
      Number(month) - 1,
      Number(day),
      Number(hour),
      Number(minute),
      Number(second),
    ),
  );

  return Number.isNaN(date.getTime()) ? null : date;
}

function fixedUtcLocalToBusinessDate(value: Date) {
  const pad = (n: number) => String(n).padStart(2, "0");
  const localIso = `${value.getUTCFullYear()}-${pad(value.getUTCMonth() + 1)}-${pad(
    value.getUTCDate(),
  )}T${pad(value.getUTCHours())}:${pad(value.getUTCMinutes())}:${pad(
    value.getUTCSeconds(),
  )}-03:00`;

  return new Date(localIso);
}

export async function POST(req: Request) {
  try {
    const body = (await req.json().catch(() => ({}))) as {
      customerName?: string;
      customerEmail?: string;
      customerPhone?: string;
      paymentPercentage?: number;
      paymentMethod?: MetodoPagamento;
      scheduledAt?: string;
      fulfillmentType?: FulfillmentType;
      deliveryAddress?: string;
      deliveryReference?: string;
      deliveryNeighborhood?: string;
      deliveryCity?: string;
      deliveryPlaceId?: string;
      deliveryLatitude?: number;
      deliveryLongitude?: number;
      audience?: string;
      items?: Array<{
        id: string;
        quantity: number;
        requestedUnits: number;
        selectedItems: Array<{ tipo: string; quantidade: number }>;
      }>;
    };
    const audience = normalizeCartAudience(body.audience);
    const { cart: persistedCart, isNew, sessionId } = await getCurrentCart(audience);
    let cart = persistedCart;

    if (body.items) {
      const persistedIds = new Set(persistedCart.items.map((item) => item.id));
      const snapshotIds = new Set(body.items.map((item) => item.id));
      if (
        persistedIds.size !== snapshotIds.size ||
        [...persistedIds].some((id) => !snapshotIds.has(id))
      ) {
        return NextResponse.json(
          { error: "O carrinho mudou durante a finalização. Revise os itens e tente novamente." },
          { status: 409 },
        );
      }

      cart = {
        ...persistedCart,
        items: persistedCart.items.map((item) => {
          const snapshotItem = body.items!.find((candidate) => candidate.id === item.id)!;
          const quantities = validateCartItemQuantities({
            product: item.product,
            audience,
            quantity: snapshotItem.quantity,
            requestedUnits: snapshotItem.requestedUnits,
            selectedItems: snapshotItem.selectedItems,
          });
          return {
            ...item,
            quantity: quantities.quantity,
            requestedUnits: quantities.usesMinimumQuantity ? quantities.requestedUnits : null,
            selectedItems: quantities.selectedItems,
          };
        }),
      };
    }
    const disponibilidade = await getDisponibilidade();
    const { unavailableFlavors } = disponibilidade;
    const snapshot = serializeCart(cart, audience, disponibilidade);

    if (snapshot.items.length === 0) {
      return NextResponse.json({ error: "Carrinho vazio." }, { status: 400 });
    }

    // Sabor que acabou depois de entrar no carrinho: o cliente precisa trocar antes de pagar.
    for (const item of snapshot.items) {
      const soldOut = String(item.category) === "COMBO"
        ? comboMissingFlavors({ categoria: item.category, comboItens: item.comboItens }, unavailableFlavors)
        : selectedUnavailableFlavors(item.selectedItems, unavailableFlavors);
      if (soldOut.length > 0) {
        return NextResponse.json(
          { error: `${item.name}: ${String(item.category) === "COMBO" ? `acabou ${soldOut.join(", ")} hoje, então esse combo está indisponível.` : flavorSoldOutMessage(soldOut)}` },
          { status: 409 },
        );
      }
    }

    const customerName = body.customerName?.trim() || "";
    const customerEmail = body.customerEmail?.trim() || "";
    const customerPhone = body.customerPhone?.trim() || "";
    const fulfillmentType: FulfillmentType = body.fulfillmentType === "DELIVERY" ? "DELIVERY" : "PICKUP";
    const deliveryAddress = body.deliveryAddress?.trim() || "";
    const deliveryReference = body.deliveryReference?.trim() || "";
    const deliveryNeighborhood = body.deliveryNeighborhood?.trim() || "";
    const deliveryCity = body.deliveryCity?.trim() || "";

    if (fulfillmentType === "DELIVERY" && (!deliveryAddress || !body.deliveryPlaceId || !deliveryNeighborhood)) {
      return NextResponse.json({ error: "Selecione um endereço válido nas sugestões do Google Maps." }, { status: 400 });
    }
    if (fulfillmentType === "DELIVERY" && deliveryReference.length < 3) {
      return NextResponse.json({ error: "Informe um ponto de referência para o entregador." }, { status: 400 });
    }

    const bairros = fulfillmentType === "DELIVERY" ? await getBairrosDeEntrega() : [];
    const delivery = fulfillmentType === "DELIVERY"
      ? getDeliveryFee(deliveryNeighborhood, deliveryCity, bairros)
      : { fee: 0, label: "Retirada", agreed: true, covered: true, needsCity: false };
    if (fulfillmentType === "DELIVERY" && !delivery.covered) {
      return NextResponse.json({ error: mensagemForaDaArea(bairros) }, { status: 400 });
    }
    const orderTotal = Number((snapshot.totalAmount + delivery.fee).toFixed(2));

    if (customerName.length < 2) {
      return NextResponse.json(
        { error: "Informe o nome para finalizar o pedido." },
        { status: 400 },
      );
    }

    if (customerPhone.replace(/\D/g, "").length < 10) {
      return NextResponse.json(
        { error: "Informe um WhatsApp válido para finalizar o pedido." },
        { status: 400 },
      );
    }

    if (!/^\S+@\S+\.\S+$/.test(customerEmail)) {
      return NextResponse.json(
        { error: "Informe um e-mail válido para o pagamento." },
        { status: 400 },
      );
    }

    const paymentPercentage = body.paymentPercentage === 50 ? 50 : 100;
    const paymentMethod = Object.values(MetodoPagamento).includes(
      body.paymentMethod as MetodoPagamento,
    )
      ? (body.paymentMethod as MetodoPagamento)
      : MetodoPagamento.PIX;
    const allowsPartial = cart.items.every(
      (item) => item.product.permitePagamentoParcial,
    );

    if (paymentPercentage === 50 && !allowsPartial) {
      return NextResponse.json(
        { error: "Um dos produtos do carrinho exige pagamento integral." },
        { status: 400 },
      );
    }

    for (const item of cart.items) {
      validateCartItemQuantities({
        product: item.product,
        audience,
        quantity: item.quantity,
        requestedUnits: item.requestedUnits ?? undefined,
        selectedItems: item.selectedItems,
      });
    }

    const scheduledAt = parseLocalScheduledAt(body.scheduledAt);

    if (!scheduledAt) {
      return NextResponse.json(
        { error: "Informe uma data e horário válidos." },
        { status: 400 },
      );
    }

    const settings = await getFullStoreStatus();
    const scheduledAtForRules = fixedUtcLocalToBusinessDate(scheduledAt);

    if (!settings.isOpen && isSameBusinessDate(scheduledAtForRules, new Date())) {
      return NextResponse.json(
        {
          error:
            "A loja está fechada para pedidos de hoje. Escolha uma data futura para continuar.",
        },
        { status: 400 },
      );
    }

    const requiredLeadHours = Math.max(
      settings.minimumLeadHours,
      ...cart.items.map((item) => item.product.antecedenciaMinimaHoras ?? settings.minimumLeadHours),
    );
    validateDeliveryDate(scheduledAtForRules, new Date(), requiredLeadHours, {
      operationSchedule: settings.operationSchedule,
    });

    if (!settings.allowMultipleOrdersPerSlot) {
      const [conflictingPedido, conflictingOrder] = await Promise.all([
        prisma.pedido.findFirst({
          where: {
            dataEntrega: scheduledAtForRules,
            status: { not: PedidoStatus.CANCELADO },
          },
          select: { id: true, codigo: true },
        }),
        prisma.order.findFirst({
          where: {
            scheduledAt,
            status: { not: OrderStatus.CANCELLED },
          },
          select: { id: true, code: true },
        }),
      ]);

      if (conflictingPedido || conflictingOrder) {
        return NextResponse.json(
          {
            error:
              "Esse horário já está reservado para outro pedido. Escolha outro horário para continuar.",
          },
          { status: 409 },
        );
      }
    }

    const payment = calculatePaymentAmounts(
      orderTotal,
      paymentPercentage,
      paymentMethod,
    );
    const orderCode = `C${Date.now().toString(36).toUpperCase()}${randomUUID().slice(0, 4).toUpperCase()}`;
    const externalReference = `cart-${orderCode}`;

    const order = await prisma.$transaction(async (tx) => {
      await reservarEstoque(tx, snapshot.items.flatMap((item) => item.selectedItems));
      for (const item of cart.items) {
        const quantities = validateCartItemQuantities({
          product: item.product,
          audience,
          quantity: item.quantity,
          requestedUnits: item.requestedUnits ?? undefined,
          selectedItems: item.selectedItems,
        });
        await tx.cartItem.update({
          where: { id: item.id },
          data: {
            quantity: quantities.quantity,
            requestedUnits: quantities.usesMinimumQuantity ? quantities.requestedUnits : null,
            selectedItems: quantities.selectedItems,
          },
        });
      }

      const createdOrder = await tx.order.create({
        data: {
        cartId: cart.id,
        externalReference,
        code: orderCode,
        scheduledAt,
        customerName,
        customerEmail,
        customerPhone,
        totalAmount: orderTotal,
        fulfillmentType,
        deliveryAddress: fulfillmentType === "DELIVERY" ? deliveryAddress : null,
        deliveryReference: fulfillmentType === "DELIVERY" ? deliveryReference : null,
        deliveryNeighborhood: fulfillmentType === "DELIVERY" ? deliveryNeighborhood : null,
        deliveryCity: fulfillmentType === "DELIVERY" ? deliveryCity : null,
        deliveryPlaceId: fulfillmentType === "DELIVERY" ? body.deliveryPlaceId : null,
        deliveryLatitude: fulfillmentType === "DELIVERY" ? body.deliveryLatitude : null,
        deliveryLongitude: fulfillmentType === "DELIVERY" ? body.deliveryLongitude : null,
        deliveryMapsUrl: fulfillmentType === "DELIVERY" ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(deliveryAddress)}&query_place_id=${encodeURIComponent(body.deliveryPlaceId || "")}` : null,
        deliveryFee: delivery.fee,
        deliveryFeeAgreed: delivery.agreed,
        paymentPercentage,
        paymentMethod,
        paymentMethodLabel: payment.methodLabel,
        feePercent: payment.feePercent,
        feeAmount: payment.feeAmount,
        chargedAmount: payment.totalToCharge,
        items: {
          create: cart.items.map((item) => {
            const quantities = validateCartItemQuantities({
              product: item.product,
              audience,
              quantity: item.quantity,
              requestedUnits: item.requestedUnits ?? undefined,
              selectedItems: item.selectedItems,
            });
            const unitPrice = getCartProductUnitPrice(item.product, audience);
            const requestedUnits = quantities.requestedUnits;
            const usesMinimumQuantity = quantities.usesMinimumQuantity;
            const pricingBaseUnits = audience === "CONFEITEIRA"
              ? item.product.quantidadeMinimaConfeiteira ?? item.product.totalUnidades
              : item.product.totalUnidades;
            const subtotal = usesMinimumQuantity
              ? Number((unitPrice * (requestedUnits / pricingBaseUnits)).toFixed(2))
              : unitPrice * item.quantity;
            const selectedItems = quantities.selectedItems;

            return {
              productId: item.productId,
              productName: item.product.nome,
              productType:
                item.product.productType?.name ||
                String(item.product.categoria),
              quantity: usesMinimumQuantity ? requestedUnits : item.quantity,
              unitPrice,
              subtotal,
              selectedItems,
            };
          }),
        },
        } as Prisma.OrderUncheckedCreateInput,
        include: { items: true },
      });

      await recordOrderEvent({
        orderId: createdOrder.id,
        event: "ORDER_CREATED",
        source: "SITE",
        newStatus: createdOrder.status,
        metadata: {
          entityType: "Order",
          code: createdOrder.code,
          externalReference: createdOrder.externalReference,
          itemCount: createdOrder.items.length,
        },
      }, tx);

      return createdOrder;
    });

    console.info("[checkout] order created", {
      orderId: order.id,
      code: order.code,
      status: order.status,
      itemCount: order.items.length,
    });

    const response = NextResponse.json({
      orderId: order.id,
      externalReference: order.externalReference,
      paymentMethod,
        chargedAmount: payment.totalToCharge,
        isConfeiteira: audience === "CONFEITEIRA",
    });

    if (isNew) {
      setCartSessionCookie(response, sessionId, audience);
    }

    return response;
  } catch (error) {
    console.error("POST /api/checkout/cart error", error);
    if (error instanceof EstoqueError) {
      return NextResponse.json({ error: error.message }, { status: 409 });
    }
    if (error instanceof CartQuantityValidationError) {
      return NextResponse.json(
        { error: error.message, details: error.details },
        { status: 400 },
      );
    }
    const message =
      error instanceof Error ? error.message : "Erro ao finalizar carrinho.";

    return NextResponse.json(
      { error: message },
      { status: 400 },
    );
  }
}
