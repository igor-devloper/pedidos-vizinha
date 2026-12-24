import { NextResponse } from "next/server";
import { MetodoPagamento, OrderSource } from "@prisma/client";
import { prisma } from "@/lib/db";
import { MercadoPagoApiError, getMercadoPagoErrorMessage } from "@/lib/mercado-pago";
import { createValidatedOrder, previewValidatedOrder, type NormalizedOrderInput } from "@/lib/order-creation-service";
import { gerarPixDoPedido, TrocaPagamentoError, trocarFormaDePagamento } from "@/lib/troca-pagamento";
import { hasValidInternalAuthorization } from "@/lib/internal-auth";
import { getOrderCheckoutUrl } from "@/lib/order-urls";

// Cliente que não informou e-mail: o Mercado Pago exige um endereço válido para o pagador,
// então usamos um endereço interno derivado do telefone (o recibo vai pelo WhatsApp).
function resolveCustomerEmail(email: string | null, phone: string) {
  const trimmed = (email || "").trim();
  if (trimmed) return trimmed;
  return `${phone.replace(/\D/g, "")}@whatsapp.vizinhasalgateria.site`;
}

export async function POST(request: Request) {
  if (!hasValidInternalAuthorization(request)) {
    console.error("WhatsApp order authentication failed: check shared API keys on site and bot.");
    return NextResponse.json({ error: "Integração de pedidos indisponível.", code: "INTERNAL_ORDER_UNAUTHORIZED" }, { status: 401 });
  }
  try {
    const body = await request.json();
    const draft = await prisma.whatsappOrderDraft.findUnique({ where: { id: String(body.draftId) } });
    if (!draft) return NextResponse.json({ error: "Draft não encontrado." }, { status: 404 });
    // Pedido já criado e o cliente quer pagar de outro jeito (ou pediu o Pix de novo).
    if (body.changePaymentTo !== undefined) {
      if (!draft.orderId) return NextResponse.json({ error: "O pedido ainda não foi criado." }, { status: 409 });
      if (!["PIX", "CARTAO_CREDITO", "CARTAO_DEBITO"].includes(body.changePaymentTo)) return NextResponse.json({ error: "Forma de pagamento inválida." }, { status: 400 });
      const { order, trocou, pixCopyPaste } = await trocarFormaDePagamento(draft.orderId, body.changePaymentTo as MetodoPagamento);
      return NextResponse.json({ order, changed: trocou, pixCopyPaste, checkoutUrl: pixCopyPaste ? undefined : getOrderCheckoutUrl(order.id) });
    }
    if (draft.orderId) {
      const order = await prisma.order.findUnique({ where: { id: draft.orderId }, include: { items: true } });
      if (!order) return NextResponse.json({ error: "Pedido vinculado não encontrado." }, { status: 404 });
      return NextResponse.json({
        order,
        repeated: true,
        pixCopyPaste: order.pixQrCode,
        checkoutUrl: order.paymentMethod === MetodoPagamento.PIX ? undefined : getOrderCheckoutUrl(order.id),
      });
    }
    const scheduledAt = new Date(String(draft.scheduledAt));
    if (Number.isNaN(scheduledAt.getTime())) throw new Error("Data e horário inválidos.");
    const input: NormalizedOrderInput = {
      customerName: String(draft.customerName || ""), customerPhone: draft.phone,
      customerEmail: resolveCustomerEmail(draft.customerEmail, draft.phone), scheduledAt,
      fulfillmentType: ["DELIVERY", "ENTREGA"].includes(String(draft.fulfillmentType).toUpperCase()) ? "DELIVERY" : "PICKUP",
      deliveryAddress: draft.deliveryStreet || undefined, deliveryNumber: draft.deliveryNumber || undefined,
      deliveryNeighborhood: draft.deliveryNeighborhood || undefined, deliveryReference: draft.deliveryReference || undefined,
      paymentMethod: Object.values(MetodoPagamento).includes(draft.paymentMethod as MetodoPagamento) ? draft.paymentMethod as MetodoPagamento : MetodoPagamento.PIX,
      paymentPercentage: draft.paymentPercentage === 50 ? 50 : 100,
      source: OrderSource.WHATSAPP, idempotencyKey: draft.id, items: draft.items as Parameters<typeof createValidatedOrder>[0]["items"],
    };
    if (body.preview === true) {
      const quote = await previewValidatedOrder(input);
      const money = (value: number) => value.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
      const summary = [
        `*Resumo do pedido de ${quote.name}*`,
        ...quote.normalizedItems.map(({ product, quantities, subtotal }) => `${quantities.usesMinimumQuantity ? quantities.requestedUnits + " unidades" : quantities.quantity + " ×"} de ${product.nome}: ${money(subtotal)}${quantities.selectedItems.length ? "\n" + quantities.selectedItems.map((item) => `  ${item.quantidade} ${item.tipo}`).join("\n") : ""}`),
        `${input.fulfillmentType === "DELIVERY" ? "Entrega" : "Retirada"}: ${scheduledAt.toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" })}`,
        ...(input.fulfillmentType === "DELIVERY" ? [`Endereço: ${draft.deliveryStreet}, ${draft.deliveryNumber}, ${draft.deliveryNeighborhood}. Referência: ${draft.deliveryReference || "Sem referência"}`, `Entrega: ${quote.delivery.agreed ? (quote.delivery.fee > 0 ? money(quote.delivery.fee) : "grátis") : "taxa a combinar"}`] : []),
        `Contato: ${quote.phone}${draft.customerEmail ? " • " + quote.email : ""}`,
        `Total dos produtos e entrega: ${money(quote.total)}`,
        `${quote.payment.methodLabel} • ${input.paymentPercentage}% agora`,
        `Taxa do pagamento: ${money(quote.payment.feeAmount)}`,
        `Valor a pagar agora: ${money(quote.payment.totalToCharge)}`,
        "Está tudo certo? Pode confirmar que eu gero o pagamento.",
      ].join("\n\n");
      return NextResponse.json({ summary });
    }
    const order = await createValidatedOrder(input);
    if (order.paymentMethod === MetodoPagamento.PIX) {
      const payment = await gerarPixDoPedido(order);
      await prisma.whatsappOrderDraft.update({ where: { id: draft.id }, data: { orderId: order.id, status: "AWAITING_PAYMENT", stage: "ORDER_CREATED", whatsappOfferDueAt: null } });
      return NextResponse.json({ order, pixCopyPaste: payment.qrCode, paymentStatus: payment.status });
    }
    await prisma.whatsappOrderDraft.update({ where: { id: draft.id }, data: { orderId: order.id, status: "AWAITING_PAYMENT", stage: "ORDER_CREATED", whatsappOfferDueAt: null } });
    return NextResponse.json({ order, checkoutUrl: getOrderCheckoutUrl(order.id) });
  } catch (error) {
    if (error instanceof MercadoPagoApiError) {
      console.error("WhatsApp Mercado Pago payment failed", { status: error.status });
      return NextResponse.json({ error: getMercadoPagoErrorMessage(error), code: "PAYMENT_PROVIDER_ERROR" }, { status: 502 });
    }
    if (error instanceof TrocaPagamentoError) return NextResponse.json({ error: error.message, code: "PAYMENT_CHANGE_REFUSED" }, { status: 409 });
    return NextResponse.json({ error: error instanceof Error ? error.message : "Falha ao criar pedido." }, { status: 400 });
  }
}
