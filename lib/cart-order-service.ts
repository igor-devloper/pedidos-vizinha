import {
  type Order,
  type OrderItem,
  type OrderStatus,
} from "@prisma/client";

import { prisma } from "@/lib/db";
import { createMercadoPagoPreference } from "@/lib/mercado-pago";
import { getStatusAuditEvent, recordOrderEvent } from "@/lib/order-audit";
import { calculatePaymentAmounts, formatCurrency, valorSemTaxa } from "@/lib/pedidos";
import { getBairrosDeEntrega } from "@/lib/business-hours";
import { getDeliveryFee, type FulfillmentType } from "@/lib/delivery";
import { sendCartOrderToPrintService } from "@/lib/print-service";
import { BUSINESS_INFO } from "@/lib/site-config";
import { getOrderBalanceUrl } from "@/lib/order-urls";
import { normalizeCartSelectedItemsCanonical, validateCartItemQuantities } from "@/lib/cart-quantity";
import { sendWhatsappText } from "@/lib/whatsapp";
import {
  formatWhatsAppList,
  formatWhatsAppMessage,
  WHATSAPP_SECTION_DIVIDER,
} from "@/lib/whatsapp-message";

/**
 * O painel responde na hora: o que depende de serviço externo (Mercado Pago, WhatsApp, impressora)
 * vai para `depois` (after() do Next). Sem `depois`, tudo é aguardado aqui mesmo.
 */
export type RodarDepois = (tarefa: () => Promise<unknown>) => void;

/** Tempo para desfazer um arraste errado antes de o cliente receber o aviso de "pronto". */
const ESPERA_AVISO_PRONTO_MS = 8000;

type CartOrderWithItems = Order & {
  items: OrderItem[];
  code?: string | null;
  scheduledAt?: Date | string | null;
};

function formatFulfillment(order: CartOrderWithItems) {
  if (order.fulfillmentType !== "DELIVERY") return ["Modalidade: RETIRADA"];
  return [
    "Modalidade: ENTREGA",
    `Endereço: ${order.deliveryAddress || "Não informado"}`,
    order.deliveryReference ? `Referência: ${order.deliveryReference}` : null,
    `Taxa de entrega: ${order.deliveryFeeAgreed ? (Number(order.deliveryFee) > 0 ? formatCurrency(Number(order.deliveryFee)) : "GRÁTIS") : "A COMBINAR"}`,
  ].filter((line): line is string => Boolean(line));
}

export function cartOrderCode(
  order: Pick<CartOrderWithItems, "id"> & { code?: string | null },
) {
  return order.code || order.id.slice(0, 10).toUpperCase();
}

function getScheduledAtDate(value: Date | string | null | undefined) {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function formatScheduledAt(order: Pick<CartOrderWithItems, "scheduledAt">) {
  const date = getScheduledAtDate(order.scheduledAt);
  if (!date) return null;

  // O carrinho salva o horário local como UTC fixo para não somar/subtrair 3h.
  // Por isso formatamos pelos campos UTC, sem conversão de fuso.
  return new Intl.DateTimeFormat("pt-BR", {
    dateStyle: "short",
    timeStyle: "short",
    timeZone: "UTC",
  }).format(date);
}

function scheduledAtToLocalIso(value: Date | string | null | undefined) {
  const date = getScheduledAtDate(value);
  if (!date) return null;

  const pad = (n: number) => String(n).padStart(2, "0");

  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(
    date.getUTCDate(),
  )}T${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}:00`;
}

function formatCartOrderItems(order: CartOrderWithItems) {
  return order.items.flatMap((item) => {
    const selectedItems = Array.isArray(item.selectedItems)
      ? item.selectedItems
        .map((entry) => {
          if (!entry || typeof entry !== "object") {
            return null;
          }

          const typed = entry as { tipo?: unknown; quantidade?: unknown };
          const tipo =
            typeof typed.tipo === "string" ? typed.tipo.trim() : "";
          const quantidade = Number(typed.quantidade);

          if (!tipo || !Number.isFinite(quantidade) || quantidade <= 0) {
            return null;
          }

          return `  - ${tipo}: ${quantidade} un`;
        })
        .filter((entry): entry is string => Boolean(entry))
      : [];

    return [
      `${item.quantity}x ${item.productName} (${item.productType}) - ${formatCurrency(Number(item.subtotal))}`,
      ...selectedItems,
    ];
  });
}

export function buildCartOrderPrintableReceipt(order: CartOrderWithItems) {
  const lines = [
    `#${BUSINESS_INFO.name}`,
    `#PEDIDO CARRINHO ${cartOrderCode(order)}`,
    // A marca vai no próprio texto do recibo (não apenas nos metadados do job),
    // garantindo que apareça em qualquer impressora térmica.
    order.isConfeiteira ? "#*** PEDIDO CONFEITEIRA ***" : null,
    "-".repeat(30),
    "#CLIENTE",
    `FEITO EM: ${new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short", timeZone: "America/Sao_Paulo" }).format(order.createdAt)}`,
    `Nome: ${order.customerName || "Não informado"}`,
    ...formatFulfillment(order),
    order.customerPhone ? `WhatsApp: ${order.customerPhone}` : null,
    order.customerEmail ? `E-mail: ${order.customerEmail}` : null,
    formatScheduledAt(order)
      ? `Entrega/retirada: ${formatScheduledAt(order)}`
      : null,
    "-".repeat(30),
    "#ITENS",
    ...formatCartOrderItems(order),
    "-".repeat(30),
    "#PAGAMENTO",
    `Forma: ${order.paymentMethodLabel}`,
    `Pago agora: ${order.saldoPagoAt ? 100 : order.paymentPercentage}%`,
    `Total pedido: ${formatCurrency(Number(order.totalAmount))}`,
    `Taxa: ${formatCurrency(Number(order.feeAmount))}`,
    `COBRADO: ${formatCurrency(Number(order.chargedAmount || order.totalAmount))}`,
  ];

  return lines.filter(Boolean).join("\n");
}

function buildCartOrderClientMessage(order: CartOrderWithItems) {
  return formatWhatsAppMessage([
    "✅ *PEDIDO CONFIRMADO*",
    [
      `👤 *Cliente:* ${order.customerName || "Nao informado"}`,
      order.customerPhone ? `📞 *WhatsApp:* ${order.customerPhone}` : null,
      formatScheduledAt(order)
        ? `📅 *Entrega/retirada:* ${formatScheduledAt(order)}`
        : null,
      ...formatFulfillment(order).map((line) => `📍 *${line}*`),
    ],
    [
      WHATSAPP_SECTION_DIVIDER,
    `🛍️ *Pedido #${cartOrderCode(order)}*`,
      order.isConfeiteira ? "🎂 *Pedido de confeiteira*" : null,
      WHATSAPP_SECTION_DIVIDER,
    ],
    [
      "📦 *Itens:*",
      ...formatWhatsAppList(formatCartOrderItems(order)).map(
        (item) => `  ${item}`,
      ),
      `💰 *Total do pedido:* ${formatCurrency(Number(order.totalAmount))}`,
      `💳 *Pagamento:* ${order.paymentMethodLabel} (${order.saldoPagoAt ? 100 : order.paymentPercentage}% pago)`,
      `   Pago agora: ${formatCurrency(Number(order.chargedAmount || order.totalAmount))}`,
    ],
    [
      WHATSAPP_SECTION_DIVIDER,
      "🥰 Obrigada pela preferência!",
      `_${BUSINESS_INFO.name}_`,
    ],
  ]);
}

function buildCartOrderOwnerMessage(order: CartOrderWithItems) {
  return formatWhatsAppMessage([
    "🔔 *NOVO PEDIDO PAGO!*",
    [
      `👤 *Cliente:* ${order.customerName || "Não informado"}`,
      order.customerPhone ? `📞 *WhatsApp:* ${order.customerPhone}` : null,
      order.customerEmail ? `✉️ *E-mail:* ${order.customerEmail}` : null,
      formatScheduledAt(order)
        ? `📅 *Entrega/retirada:* ${formatScheduledAt(order)}`
        : null,
      ...formatFulfillment(order).map((line) => `📍 *${line}*`),
    ],
    [
      WHATSAPP_SECTION_DIVIDER,
    `🛍️ *Pedido #${cartOrderCode(order)}*`,
      order.isConfeiteira ? "🎂 *PEDIDO DE CONFEITEIRA*" : null,
      WHATSAPP_SECTION_DIVIDER,
    ],
    [
      "📦 *Itens:*",
      ...formatWhatsAppList(formatCartOrderItems(order)).map(
        (item) => `  ${item}`,
      ),
      `💰 *Total do pedido:* ${formatCurrency(Number(order.totalAmount))}`,
      `💳 *Pagamento:* ${order.paymentMethodLabel} (${order.saldoPagoAt ? 100 : order.paymentPercentage}% pago)`,
      `   Pago agora, sem a taxa: ${formatCurrency(valorSemTaxa(Number(order.chargedAmount || order.totalAmount), Number(order.totalAmount), order.paymentMethod))}`,
    ],
  ]);
}

function buildCourierOrderMessage(order: CartOrderWithItems) {
  return formatWhatsAppMessage([
    "🛵 *NOVA ENTREGA AGENDADA*",
    [
      `🛍️ *Pedido #${cartOrderCode(order)}*`,
      `👤 *Cliente:* ${order.customerName || "Não informado"}`,
      order.customerPhone ? `📞 *Contato:* ${order.customerPhone}` : null,
      formatScheduledAt(order) ? `🕒 *Horário combinado:* ${formatScheduledAt(order)}` : null,
    ],
    [
      `📍 *Endereço:* ${order.deliveryAddress || "Não informado"}`,
      order.deliveryReference ? `🏠 *Referência:* ${order.deliveryReference}` : null,
      order.deliveryMapsUrl ? `🗺️ *Google Maps:* ${order.deliveryMapsUrl}` : null,
      `💵 *Taxa:* ${order.deliveryFeeAgreed ? (Number(order.deliveryFee) > 0 ? formatCurrency(Number(order.deliveryFee)) : "grátis") : "a combinar"}`,
    ],
    ["📦 *Resumo:*", ...formatWhatsAppList(formatCartOrderItems(order)).map((item) => `  ${item}`)],
    "Avisaremos novamente quando o pedido estiver pronto para buscar.",
  ]);
}

function buildCourierReadyMessage(order: CartOrderWithItems) {
  return formatWhatsAppMessage([
    "✅🛵 *PEDIDO PRONTO PARA ENTREGA*",
    `O pedido *#${cartOrderCode(order)}* já pode ser buscado na ${BUSINESS_INFO.name}.`,
    [
      `👤 *Cliente:* ${order.customerName || "Não informado"}`,
      order.customerPhone ? `📞 *Contato:* ${order.customerPhone}` : null,
      formatScheduledAt(order) ? `🕒 *Entrega combinada:* ${formatScheduledAt(order)}` : null,
      `📍 *Endereço:* ${order.deliveryAddress || "Não informado"}`,
      order.deliveryReference ? `🏠 *Referência:* ${order.deliveryReference}` : null,
      order.deliveryMapsUrl ? `🗺️ *Abrir no Google Maps:* ${order.deliveryMapsUrl}` : null,
    ],
  ]);
}

function buildCartOrderReadyMessage(
  order: Pick<
    Order,
    | "id"
    | "customerName"
    | "paymentPercentage"
    | "saldoInitPoint"
    | "saldoTotalCobrado"
    | "saldoPagoAt"
    | "fulfillmentType"
    | "deliveryAddress"
    | "scheduledAt"
  >,
) {
  const hasPendingBalance =
    !order.saldoPagoAt &&
    order.saldoInitPoint &&
    order.saldoTotalCobrado !== null;

  return formatWhatsAppMessage([
    order.fulfillmentType === "DELIVERY" ? "🎉🍽️ *Seu pedido está pronto!*" : "🎉🍽️ *Seu pedido está pronto para retirada!*",
    [
      `Olá, ${order.customerName || "cliente"}! 👋`,
      `Seu pedido *#${cartOrderCode(order)}* da *${BUSINESS_INFO.name}* já está prontinho. 😍`,
      order.fulfillmentType === "DELIVERY"
        ? `🛵 Vamos enviar para ${order.deliveryAddress || "o endereço combinado"}${formatScheduledAt(order) ? ` no horário combinado de ${formatScheduledAt(order)}` : ""}.`
        : "📍 Já pode vir retirar!",
    ],
    hasPendingBalance
      ? [
        "💰 *Falta um valor para quitar seu pedido*",
        `Valor restante: *${formatCurrency(Number(order.saldoTotalCobrado))}*`,
        "🔗 Pague pelo checkout seguro da Vizinha:",
        getOrderBalanceUrl(order.id),
      ]
      : null,
    "🙏 Agradecemos pela preferência e esperamos você!",
    `💬 Qualquer dúvida, fale conosco no WhatsApp: ${BUSINESS_INFO.supportPhone}`,
  ]);
}

async function ensureCartOrderBalanceCharge(order: CartOrderWithItems) {
  if (order.saldoPagoAt) {
    return null;
  }

  if (
    order.saldoExternalReference &&
    order.saldoPreferenceId &&
    order.saldoInitPoint &&
    order.saldoTotalCobrado !== null
  ) {
    return {
      saldoExternalReference: order.saldoExternalReference,
      saldoPreferenceId: order.saldoPreferenceId,
      saldoInitPoint: order.saldoInitPoint,
      saldoTotalCobrado: Number(order.saldoTotalCobrado),
    };
  }

  const totalWithPaymentFee = calculatePaymentAmounts(Number(order.totalAmount), 100, order.paymentMethod).totalToCharge;
  const alreadyPaid = Number(order.chargedAmount || 0);
  const remainingAmount = Number((totalWithPaymentFee - alreadyPaid).toFixed(2));
  if (remainingAmount <= 0) return null;
  const saldoExternalReference = `${order.externalReference}-saldo`;
  const preference = await createMercadoPagoPreference({
    pedido: {
      codigo: `${cartOrderCode(order)}-SALDO`,
      mpExternalReference: saldoExternalReference,
      produtoNomeSnapshot: `Pedido ${cartOrderCode(order)} - saldo final`,
      totalCobrado: remainingAmount,
      clienteNome: order.customerName || "Cliente",
      clienteEmail: order.customerEmail,
      clienteTelefone: order.customerPhone || "",
      metodoPagamento: order.paymentMethod,
    },
    payer: {
      name: order.customerName || "Cliente",
      email: order.customerEmail,
      phone: order.customerPhone,
    },
  });

  return {
    saldoExternalReference,
    saldoPreferenceId: preference.id,
    saldoInitPoint: preference.init_point,
    saldoTotalCobrado: remainingAmount,
  };
}

function hasOutstandingCartOrderBalance(order: CartOrderWithItems) {
  if (order.saldoPagoAt) return false;
  const totalWithPaymentFee = calculatePaymentAmounts(Number(order.totalAmount), 100, order.paymentMethod).totalToCharge;
  return totalWithPaymentFee - Number(order.chargedAmount || 0) > 0.005;
}

async function loadCartOrder(id: string) {
  return prisma.order.findUnique({
    where: { id },
    include: { items: true },
  });
}

async function notifyPaidCartOrder(order: CartOrderWithItems) {
  if (!order.notificadoClienteAt && order.customerPhone) {
    const claimedAt = new Date();
    const claim = await prisma.order.updateMany({
      where: { id: order.id, notificadoClienteAt: null },
      data: { notificadoClienteAt: claimedAt },
    });

    if (claim.count > 0) {
      try {
        const result = await sendWhatsappText(
          order.customerPhone,
          buildCartOrderClientMessage(order),
        );
        if (!result.ok) {
          throw new Error(
            "Envio para cliente não confirmado pelo serviço de WhatsApp.",
          );
        }
      } catch (error) {
        await prisma.order.updateMany({
          where: { id: order.id, notificadoClienteAt: claimedAt },
          data: { notificadoClienteAt: null },
        });
        console.error("Falha ao notificar cliente do carrinho via WhatsApp", {
          orderId: order.id,
          error,
        });
      }
    }
  }

  if (!order.notificadoVizinhaAt && BUSINESS_INFO.ownerPhone) {
    const claimedAt = new Date();
    const claim = await prisma.order.updateMany({
      where: { id: order.id, notificadoVizinhaAt: null },
      data: { notificadoVizinhaAt: claimedAt },
    });

    if (claim.count > 0) {
      try {
        const result = await sendWhatsappText(
          BUSINESS_INFO.ownerPhone,
          buildCartOrderOwnerMessage(order),
        );
        if (!result.ok) {
          throw new Error(
            "Envio para Vizinha não confirmado pelo serviço de WhatsApp.",
          );
        }
      } catch (error) {
        await prisma.order.updateMany({
          where: { id: order.id, notificadoVizinhaAt: claimedAt },
          data: { notificadoVizinhaAt: null },
        });
        console.error(
          "Falha ao notificar Vizinha sobre carrinho via WhatsApp",
          { orderId: order.id, error },
        );
      }
    }
  }

  if (order.fulfillmentType === "DELIVERY" && !order.notifiedCourierAt) {
    const settings = await prisma.storeSettings.findUnique({ where: { id: "singleton" }, select: { motorcycleCourierPhone: true } });
    if (settings?.motorcycleCourierPhone) {
      const claimedAt = new Date();
      const claim = await prisma.order.updateMany({ where: { id: order.id, notifiedCourierAt: null }, data: { notifiedCourierAt: claimedAt } });
      if (claim.count > 0) {
        try {
          const result = await sendWhatsappText(settings.motorcycleCourierPhone, buildCourierOrderMessage(order));
          if (!result.ok) throw new Error("Envio ao motoboy não confirmado.");
        } catch (error) {
          await prisma.order.updateMany({ where: { id: order.id, notifiedCourierAt: claimedAt }, data: { notifiedCourierAt: null } });
          console.error("Falha ao enviar nova entrega ao motoboy", { orderId: order.id, error });
        }
      }
    }
  }
}

async function printAcceptedCartOrder(order: CartOrderWithItems) {
  if (order.impressoAutomaticamenteAt) {
    return order;
  }

  const claimedAt = new Date();
  const claim = await prisma.order.updateMany({
    where: { id: order.id, impressoAutomaticamenteAt: null },
    data: { impressoAutomaticamenteAt: claimedAt },
  });

  if (claim.count === 0) {
    return order;
  }

  try {
    await sendCartOrderToPrintService({
      orderId: order.id,
      code: cartOrderCode(order),
      isConfeiteira: order.isConfeiteira,
      reason: "auto-accepted",
      receipt: buildCartOrderPrintableReceipt(order),
      customerName: order.customerName,
      customerPhone: order.customerPhone,
      deliveryAt: scheduledAtToLocalIso(order.scheduledAt) || undefined,
      total: Number(order.chargedAmount || order.totalAmount),
    });

    const printed = await prisma.order.findUnique({
      where: { id: order.id },
      include: { items: true },
    });

    return printed || { ...order, impressoAutomaticamenteAt: claimedAt };
  } catch (error) {
    await prisma.order.updateMany({
      where: { id: order.id, impressoAutomaticamenteAt: claimedAt },
      data: { impressoAutomaticamenteAt: null },
    });

    console.error("Falha ao imprimir pedido do carrinho aceito", {
      orderId: order.id,
      error,
    });
    return order;
  }
}

export async function acceptPaidCartOrder(order: CartOrderWithItems) {
  await notifyPaidCartOrder(order);
  return printAcceptedCartOrder(order);
}

async function acceptPaidCartOrderLater(order: CartOrderWithItems, depois?: RodarDepois) {
  if (!depois) return acceptPaidCartOrder(order);
  depois(() => acceptPaidCartOrder(order));
  return order;
}

export async function processPaidCartOrdersSideEffects() {
  const orders = await prisma.order.findMany({
    where: {
      status: "PAID",
      OR: [
        { impressoAutomaticamenteAt: null },
        { notificadoClienteAt: null },
        { notificadoVizinhaAt: null },
        { AND: [{ fulfillmentType: "DELIVERY" }, { notifiedCourierAt: null }] },
      ],
    },
    include: { items: true },
    take: 20,
  });

  for (const order of orders) {
    await acceptPaidCartOrder(order);
  }
}


export async function printCartOrderReceipt(id: string) {
  const order = await loadCartOrder(id);

  if (!order) {
    throw new Error("Pedido do carrinho não encontrado.");
  }

  await sendCartOrderToPrintService({
    orderId: order.id,
    code: cartOrderCode(order),
    isConfeiteira: order.isConfeiteira,
    reason: "manual",
    receipt: buildCartOrderPrintableReceipt(order),
    customerName: order.customerName,
    customerPhone: order.customerPhone,
    deliveryAt: scheduledAtToLocalIso(order.scheduledAt) || undefined,
    total: Number(order.chargedAmount || order.totalAmount),
  });

  return prisma.order.update({
    where: { id: order.id },
    data: { impressoAutomaticamenteAt: order.impressoAutomaticamenteAt || new Date() },
    include: { items: true },
  });
}

export type EditCartOrderItem = {
  /** Item que já estava no pedido. */
  itemId?: string;
  /** Vazio quando o produto do item já foi excluído do cadastro. */
  productId?: string | null;
  quantity: number;
  selectedItems?: Array<{ tipo: string; quantidade: number }>;
};

type SavedItem = CartOrderWithItems["items"][number];

function sameSelection(left: unknown, right: unknown) {
  const key = (value: unknown) =>
    JSON.stringify(
      normalizeCartSelectedItemsCanonical(value)
        .map((item) => [item.tipo.toLocaleLowerCase("pt-BR"), item.quantidade] as const)
        .sort(([a], [b]) => a.localeCompare(b)),
    );
  return key(left) === key(right);
}

/** Item com produto excluído ou fora de venda: mantém nome e preço combinados, ajustando a quantidade. */
function rebuildSavedItem(saved: SavedItem, item: EditCartOrderItem) {
  const selectedItems = normalizeCartSelectedItemsCanonical(item.selectedItems);
  const units = (value: unknown) =>
    normalizeCartSelectedItemsCanonical(value).reduce((sum, entry) => sum + entry.quantidade, 0);
  const requiredUnits = Math.round((units(saved.selectedItems) * item.quantity) / saved.quantity);
  if (requiredUnits > 0 && units(selectedItems) !== requiredUnits) {
    throw new Error(`${saved.productName}: selecione exatamente ${requiredUnits} unidades nos sabores.`);
  }
  return {
    productId: saved.productId,
    productName: saved.productName,
    productType: saved.productType,
    quantity: item.quantity,
    unitPrice: Number(saved.unitPrice),
    subtotal: Number(((Number(saved.subtotal) * item.quantity) / saved.quantity).toFixed(2)),
    selectedItems,
  };
}

export async function editCartOrder({
  id,
  items,
  fulfillmentType,
  deliveryAddress,
  deliveryReference,
  deliveryNeighborhood,
  deliveryPlaceId,
  deliveryCity,
  deliveryLatitude,
  deliveryLongitude,
  scheduledAt,
  paidAmount,
  depois,
}: {
  id: string;
  items: EditCartOrderItem[];
  depois?: RodarDepois;
  fulfillmentType: FulfillmentType;
  deliveryAddress?: string;
  deliveryReference?: string;
  deliveryNeighborhood?: string;
  deliveryPlaceId?: string;
  deliveryCity?: string;
  deliveryLatitude?: number;
  deliveryLongitude?: number;
  scheduledAt: string;
  paidAmount: number;
}) {
  const current = await loadCartOrder(id);
  if (!current) throw new Error("Pedido do carrinho não encontrado.");
  if (current.status === "CANCELLED") throw new Error("Pedido cancelado não pode ser alterado.");
  if (current.saldoPagoAt) throw new Error("A segunda metade deste pedido já está paga. Para editar, desmarque o pagamento dela primeiro.");
  if (items.length === 0) throw new Error("Mantenha ao menos um produto no pedido.");

  const productIds = [...new Set(items.flatMap((item) => item.productId || []))];
  const products = await prisma.produto.findMany({
    where: { id: { in: productIds }, ativo: true },
    omit: { imagemBase64: true },
    include: { productType: true },
  });
  const productById = new Map(products.map((product) => [product.id, product]));
  const savedById = new Map(current.items.map((item) => [item.id, item]));

  const normalizedItems = items.map((item) => {
    const saved = item.itemId ? savedById.get(item.itemId) : undefined;
    const product = item.productId ? productById.get(item.productId) : undefined;
    const sameProduct = saved && (saved.productId ?? null) === (item.productId ?? null);

    // Item que não mudou fica exatamente como foi vendido, mesmo que o preço ou as regras tenham mudado.
    if (
      sameProduct &&
      (!product || (saved.quantity === item.quantity && sameSelection(saved.selectedItems, item.selectedItems)))
    ) {
      return rebuildSavedItem(saved, item);
    }
    if (!product) throw new Error("Um dos produtos selecionados não está mais disponível.");

    let quantities;
    try {
      quantities = validateCartItemQuantities({
        product,
        audience: current.isConfeiteira ? "CONFEITEIRA" : "VIZINHA",
        quantity: item.quantity,
        requestedUnits: item.quantity,
        selectedItems: item.selectedItems ?? [],
      });
    } catch (error) {
      throw new Error(`${product.nome}: ${error instanceof Error ? error.message : "quantidade inválida."}`);
    }

    const unitPrice = current.isConfeiteira && product.precoConfeiteira !== null
      ? Number(product.precoConfeiteira)
      : Number(product.preco);
    const pricingBaseUnits = current.isConfeiteira
      ? product.quantidadeMinimaConfeiteira || product.totalUnidades
      : product.totalUnidades;
    return {
      productId: product.id,
      productName: product.nome,
      productType: product.productType?.name || String(product.categoria),
      quantity: item.quantity,
      unitPrice,
      subtotal: Number(
        (quantities.usesMinimumQuantity
          ? unitPrice * (item.quantity / pricingBaseUnits)
          : unitPrice * item.quantity
        ).toFixed(2),
      ),
      selectedItems: quantities.selectedItems,
    };
  });

  const isDelivery = fulfillmentType === "DELIVERY";
  const address = deliveryAddress?.trim() || "";
  const neighborhood = deliveryNeighborhood?.trim() || "";
  const reference = deliveryReference?.trim() || "";
  if (isDelivery && (!address || !neighborhood || reference.length < 3)) throw new Error("Informe endereço, bairro e referência para a entrega.");
  // Mesmo bairro: fica a taxa combinada na venda, mesmo que o preço tenha mudado nas Configurações.
  const mesmoBairro = current.fulfillmentType === "DELIVERY" && current.deliveryFeeAgreed && current.deliveryNeighborhood?.trim() === neighborhood;
  const delivery = !isDelivery
    ? { fee: 0, agreed: true }
    : mesmoBairro
      ? { fee: Number(current.deliveryFee), agreed: true }
      : getDeliveryFee(neighborhood, undefined, await getBairrosDeEntrega());
  const totalAmount = Number((normalizedItems.reduce((sum, item) => sum + item.subtotal, 0) + delivery.fee).toFixed(2));
  const scheduledMatch = scheduledAt.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
  if (!scheduledMatch) throw new Error("Informe uma data e hora válidas para retirada/entrega.");
  const [, year, month, day, hour, minute] = scheduledMatch;
  const normalizedScheduledAt = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day), Number(hour), Number(minute)));
  const fullCharge = calculatePaymentAmounts(totalAmount, 100, current.paymentMethod).totalToCharge;
  const normalizedPaidAmount = Number(paidAmount.toFixed(2));
  if (!Number.isFinite(normalizedPaidAmount) || normalizedPaidAmount < 0 || normalizedPaidAmount > fullCharge + 0.005) {
    throw new Error(`O valor pago, sem a taxa, deve ficar entre R$ 0,00 e ${formatCurrency(totalAmount)}.`);
  }
  const paymentPercentage = fullCharge > 0 ? Math.min(100, Math.max(0, Math.round(normalizedPaidAmount / fullCharge * 100))) : 100;

  const order = await prisma.$transaction(async (tx) => {
    await tx.orderItem.deleteMany({ where: { orderId: id } });
    const updatedOrder = await tx.order.update({
      where: { id },
      data: {
        totalAmount,
        scheduledAt: normalizedScheduledAt,
        chargedAmount: normalizedPaidAmount,
        paymentPercentage,
        fulfillmentType,
        deliveryAddress: isDelivery ? address : null,
        deliveryReference: isDelivery ? reference : null,
        deliveryNeighborhood: isDelivery ? neighborhood : null,
        deliveryCity: isDelivery ? deliveryCity || null : null,
        deliveryPlaceId: isDelivery ? deliveryPlaceId || null : null,
        deliveryLatitude: isDelivery ? deliveryLatitude || null : null,
        deliveryLongitude: isDelivery ? deliveryLongitude || null : null,
        deliveryMapsUrl: isDelivery && deliveryPlaceId ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}&query_place_id=${encodeURIComponent(deliveryPlaceId)}` : null,
        deliveryFee: delivery.fee,
        deliveryFeeAgreed: delivery.agreed,
        saldoExternalReference: null,
        saldoPreferenceId: null,
        saldoInitPoint: null,
        saldoPaymentId: null,
        saldoTotalCobrado: null,
        saldoPagoAt: null,
        saldoCobrancaEnviadaAt: null,
        notificadoProntoClienteAt: current.status === "READY" ? null : current.notificadoProntoClienteAt,
        notifiedCourierAt: isDelivery ? null : current.notifiedCourierAt,
        notifiedCourierReadyAt: isDelivery ? null : current.notifiedCourierReadyAt,
        items: { create: normalizedItems },
      },
      include: { items: true },
    });
    await recordOrderEvent({
      orderId: updatedOrder.id,
      event: "ORDER_EDITED",
      source: "ADMIN",
      previousStatus: current.status,
      newStatus: updatedOrder.status,
      metadata: {
        entityType: "Order",
        previousItemCount: current.items.length,
        newItemCount: updatedOrder.items.length,
        previousScheduledAt: current.scheduledAt?.toISOString() || null,
        newScheduledAt: updatedOrder.scheduledAt?.toISOString() || null,
        previousPaidAmount: Number(current.chargedAmount),
        newPaidAmount: Number(updatedOrder.chargedAmount),
      },
    }, tx);
    return updatedOrder;
  });

  const avisarAlteracao = async () => {
    if (!order.customerPhone) return;
    const deliveryLabel = isDelivery
      ? `Entrega: ${delivery.agreed ? (delivery.fee > 0 ? formatCurrency(delivery.fee) : "grátis") : "taxa a combinar"}`
      : "Modalidade: RETIRADA";
    const changedItems = formatCartOrderItems(order).join("\n");
    await sendWhatsappText(
      order.customerPhone,
      [
        "✏️ *PEDIDO ATUALIZADO*",
        `Seu pedido #${cartOrderCode(order)} foi alterado.`,
        "",
        "📦 *Resumo atualizado:*",
        changedItems,
        "",
        `📍 *${deliveryLabel}*`,
        isDelivery ? `Endereço: ${address}` : null,
        isDelivery && reference ? `Referência: ${reference}` : null,
        `🕒 *Nova data/hora:* ${formatScheduledAt(order) || "Não informada"}`,
        `💰 *Total anterior:* ${formatCurrency(Number(current.totalAmount))}`,
        `💰 *Novo total:* ${formatCurrency(totalAmount)}`,
        `✅ *Valor pago registrado:* ${formatCurrency(normalizedPaidAmount)}`,
        `💳 *Saldo estimado:* ${formatCurrency(Math.max(0, fullCharge - normalizedPaidAmount))}`,
        "",
        "Quando o pedido ficar pronto, enviaremos o link seguro caso reste algum valor.",
      ].filter((line): line is string => Boolean(line)).join("\n"),
    ).catch((error) => console.error("Falha ao avisar alteração do pedido", { orderId: id, error }));
  };
  if (depois) depois(avisarAlteracao);
  else await avisarAlteracao();

  return order.status === "PAID" && order.fulfillmentType === "DELIVERY"
    ? acceptPaidCartOrderLater(order, depois)
    : order;
}

export async function updateCartOrderStatus(
  id: string,
  status: OrderStatus,
  { depois }: { depois?: RodarDepois } = {},
) {
  const current = await loadCartOrder(id);

  if (!current) {
    throw new Error("Pedido do carrinho não encontrado.");
  }

  const enteringReady = status === "READY" && current.status !== "READY";
  // Voltar de "entregue" é correção de clique: o cliente e o motoboy já receberam o aviso de pronto.
  const avisarDeNovo = enteringReady && current.status !== "DELIVERED";

  const order = await prisma.order.update({
    where: { id },
    data: {
      status,
      // "Entregue" guarda a hora em que ficou pronto: o estoque usa para saber se já tinha saído da prateleira.
      prontoAt: avisarDeNovo
        ? new Date()
        : status === "READY" || status === "DELIVERED"
          ? current.prontoAt ?? new Date()
          : null,
      notificadoProntoClienteAt: avisarDeNovo ? null : current.notificadoProntoClienteAt,
      notifiedCourierReadyAt: avisarDeNovo ? null : current.notifiedCourierReadyAt,
      saldoCobrancaEnviadaAt: avisarDeNovo ? null : current.saldoCobrancaEnviadaAt,
    },
    include: { items: true },
  });

  if (order.status !== current.status) {
    await recordOrderEvent({
      orderId: order.id,
      event: getStatusAuditEvent(order.status),
      source: "ADMIN",
      previousStatus: current.status,
      newStatus: order.status,
      metadata: { entityType: "Order" },
    });
  }

  if (status === "READY") {
    if (!depois) return (await finishReadyCartOrder(id)) ?? order;
    depois(async () => {
      await new Promise((resolve) => setTimeout(resolve, ESPERA_AVISO_PRONTO_MS));
      await finishReadyCartOrder(id);
    });
  }

  if (status === "PAID" && current.status !== "PAID") {
    return acceptPaidCartOrderLater(order, depois);
  }

  return order;
}

/**
 * Segunda metade do "pronto": gera a cobrança do saldo e avisa cliente e motoboy. Relê o pedido antes,
 * então quem voltou a etapa dentro da espera não dispara nada. Pode rodar de novo sem repetir aviso.
 */
async function finishReadyCartOrder(id: string) {
  let order = await loadCartOrder(id);
  if (!order || order.status !== "READY") return order;

  if (!order.saldoPagoAt && !order.saldoInitPoint && hasOutstandingCartOrderBalance(order)) {
    // Sem o link do saldo não avisa: a próxima atualização do painel tenta de novo.
    const balanceCharge = await ensureCartOrderBalanceCharge(order);
    if (balanceCharge) {
      order = await prisma.order.update({
        where: { id },
        data: balanceCharge,
        include: { items: true },
      });
      await recordOrderEvent({
        orderId: order.id,
        event: "PAYMENT_CREATED",
        source: "SYSTEM",
        previousStatus: order.status,
        newStatus: order.status,
        metadata: {
          entityType: "Order",
          paymentKind: "BALANCE_PREFERENCE",
          preferenceId: balanceCharge.saldoPreferenceId,
          externalReference: balanceCharge.saldoExternalReference,
        },
      });
    }
  }

  await Promise.all([notifyReadyCustomer(order), notifyReadyCourier(order)]);
  return order;
}

async function notifyReadyCustomer(order: CartOrderWithItems) {
  if (!order.customerPhone || order.notificadoProntoClienteAt) return;
  const claimedAt = new Date();
  const claim = await prisma.order.updateMany({
    where: { id: order.id, status: "READY", notificadoProntoClienteAt: null },
    data: { notificadoProntoClienteAt: claimedAt },
  });
  if (claim.count === 0) return;

  try {
    const result = await sendWhatsappText(order.customerPhone, buildCartOrderReadyMessage(order));
    if (!result.ok) {
      throw new Error("Envio de pronto para cliente não confirmado pelo serviço de WhatsApp.");
    }
    if (!order.saldoPagoAt && order.saldoInitPoint) {
      await prisma.order.update({
        where: { id: order.id },
        data: { saldoCobrancaEnviadaAt: claimedAt },
      });
    }
  } catch (error) {
    await prisma.order.updateMany({
      where: { id: order.id, notificadoProntoClienteAt: claimedAt },
      data: { notificadoProntoClienteAt: null },
    });
    console.error("Falha ao notificar pedido do carrinho pronto", { orderId: order.id, error });
  }
}

async function notifyReadyCourier(order: CartOrderWithItems) {
  if (order.fulfillmentType !== "DELIVERY" || order.notifiedCourierReadyAt) return;
  const settings = await prisma.storeSettings.findUnique({
    where: { id: "singleton" },
    select: { motorcycleCourierPhone: true },
  });
  if (!settings?.motorcycleCourierPhone) return;
  const claimedAt = new Date();
  const claim = await prisma.order.updateMany({
    where: { id: order.id, status: "READY", notifiedCourierReadyAt: null },
    data: { notifiedCourierReadyAt: claimedAt },
  });
  if (claim.count === 0) return;

  try {
    const result = await sendWhatsappText(settings.motorcycleCourierPhone, buildCourierReadyMessage(order));
    if (!result.ok) throw new Error("Envio de pedido pronto ao motoboy não confirmado.");
  } catch (error) {
    await prisma.order.updateMany({
      where: { id: order.id, notifiedCourierReadyAt: claimedAt },
      data: { notifiedCourierReadyAt: null },
    });
    console.error("Falha ao avisar pedido pronto ao motoboy", { orderId: order.id, error });
  }
}

export async function processReadyCartOrderBalanceCharges() {
  // Não atropela o tempo de desfazer de quem acabou de marcar como pronto.
  const prontoAt = { lt: new Date(Date.now() - ESPERA_AVISO_PRONTO_MS * 2) };
  const [balanceOrders, courierOrders] = await Promise.all([
    prisma.order.findMany({
      where: { status: "READY", saldoPagoAt: null, saldoInitPoint: null, prontoAt },
      select: { id: true }, take: 20,
    }),
    prisma.order.findMany({
      where: { status: "READY", fulfillmentType: "DELIVERY", notifiedCourierReadyAt: null, prontoAt },
      select: { id: true }, take: 20,
    }),
  ]);
  const orders = Array.from(new Map([...balanceOrders, ...courierOrders].map((order) => [order.id, order])).values());

  for (const order of orders) {
    try {
      await finishReadyCartOrder(order.id);
    } catch (error) {
      console.error("Falha ao processar cobranca de saldo do carrinho", {
        orderId: order.id,
        error,
      });
    }
  }
}

export async function markCartOrderPaidManually({
  id,
  depois,
}: {
  id: string;
  valorPago?: number;
  observacao?: string;
  depois?: RodarDepois;
}) {
  const order = await loadCartOrder(id);

  if (!order) {
    throw new Error("Pedido do carrinho não encontrado.");
  }

  if (order.status === "CANCELLED") {
    throw new Error("Pedido cancelado não pode ser confirmado.");
  }

  // "Já pagou tudo" marca a segunda metade antes: a provisão dela não pode fazer pular a da primeira.
  const provisaoSaldo = order.saldoPagoAt && order.saldoPaymentId === `manual-saldo-${order.id}`
    ? Number(order.saldoTotalCobrado) * 0.1
    : 0;
  const jaProvisionado = Number(order.provisionAmount) > provisaoSaldo + 0.011;

  const updated = await prisma.order.update({
    where: { id: order.id },
    data: {
      status: "PAID",
      mercadoPagoPaymentId: `manual-cash-${order.id}`,
      // Já provisionado: o pedido só voltou de etapa e foi confirmado de novo.
      ...(jaProvisionado
        ? {}
        : { provisionAmount: Number((Number(order.provisionAmount) + Number(order.chargedAmount) * 0.1).toFixed(2)), provisionTransferredAt: null }),
    },
    include: { items: true },
  });

  if (order.status !== "PAID") {
    await recordOrderEvent({
      orderId: updated.id,
      event: "PAYMENT_APPROVED",
      source: "ADMIN",
      previousStatus: order.status,
      newStatus: updated.status,
      metadata: {
        entityType: "Order",
        paymentKind: "MANUAL",
      },
    });
    await recordOrderEvent({
      orderId: updated.id,
      event: getStatusAuditEvent(updated.status),
      source: "ADMIN",
      previousStatus: order.status,
      newStatus: updated.status,
      metadata: { entityType: "Order", trigger: "MANUAL_PAYMENT" },
    });
  }

  if (order.cartId) {
    const cleanup = await prisma.cartItem.deleteMany({ where: { cartId: order.cartId } });
    console.info("[cart-cleanup] manually paid cart items removed; order retained", {
      orderId: updated.id,
      cartId: order.cartId,
      removedCartItemCount: cleanup.count,
      retainedOrderItemCount: updated.items.length,
    });
  }

  return acceptPaidCartOrderLater(updated, depois);
}
