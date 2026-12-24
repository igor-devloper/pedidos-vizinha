import { MetodoPagamento, type Order } from "@prisma/client";

import { prisma } from "@/lib/db";
import { conferirAntesDePagar, validadeDoPix } from "@/lib/estoque-service";
import { createCartMercadoPagoPixPayment } from "@/lib/mercado-pago";
import { recordOrderEvent } from "@/lib/order-audit";
import { calculatePaymentAmounts } from "@/lib/pedidos";
import { motivoParaNaoTrocar, pixAindaVale } from "@/lib/troca-pagamento-regras";

export class TrocaPagamentoError extends Error {}

/** Cria o Pix de um pedido e grava no pedido. Usado na criação e na troca de cartão para Pix. */
export async function gerarPixDoPedido(order: Order, idempotencySuffix?: string) {
  const payment = await createCartMercadoPagoPixPayment({
    order,
    payer: { email: order.customerEmail, name: order.customerName, phone: order.customerPhone },
    chargedAmount: Number(order.chargedAmount),
    expiraEm: await validadeDoPix(order.createdAt),
    idempotencySuffix,
  });
  await prisma.order.update({
    where: { id: order.id },
    data: {
      mercadoPagoPaymentId: String(payment.id), mercadoPagoStatusDetail: payment.statusDetail,
      pixQrCode: payment.qrCode, pixQrCodeBase64: payment.qrCodeBase64,
      pixExpirationDate: payment.expirationDate ? new Date(payment.expirationDate) : null,
    },
  });
  await recordOrderEvent({ orderId: order.id, event: "PAYMENT_CREATED", source: "WHATSAPP", newStatus: order.status, metadata: { paymentId: String(payment.id), method: "PIX" } });
  return payment;
}

/**
 * Troca a forma de pagamento de um pedido já criado e ainda não pago, refazendo a taxa.
 * Se a forma já for a pedida, só devolve o pagamento atual (o cliente pediu o Pix de novo).
 */
export async function trocarFormaDePagamento(orderId: string, metodo: MetodoPagamento) {
  let order = await prisma.order.findUnique({ where: { id: orderId } });
  if (!order) throw new TrocaPagamentoError("Pedido vinculado não encontrado.");
  const motivo = motivoParaNaoTrocar(order, metodo);
  if (motivo) throw new TrocaPagamentoError(motivo);

  const trocou = order.paymentMethod !== metodo;
  if (trocou) {
    const valores = calculatePaymentAmounts(Number(order.totalAmount), order.paymentPercentage === 50 ? 50 : 100, metodo);
    // Só troca se ninguém pagou nem abriu outra cobrança entre a leitura e agora.
    const { count } = await prisma.order.updateMany({
      where: { id: order.id, status: "PENDING", paymentMethod: order.paymentMethod, mercadoPagoPaymentId: order.mercadoPagoPaymentId },
      data: {
        paymentMethod: metodo, paymentMethodLabel: valores.methodLabel, feePercent: valores.feePercent,
        feeAmount: valores.feeAmount, chargedAmount: valores.totalToCharge,
        mercadoPagoPaymentId: null, mercadoPagoStatusDetail: null,
      },
    });
    if (count !== 1) throw new TrocaPagamentoError("O pagamento desse pedido acabou de mudar. Confira antes de trocar.");
    await recordOrderEvent({ orderId: order.id, event: "ORDER_EDITED", source: "WHATSAPP", previousStatus: order.status, newStatus: order.status, metadata: { campo: "paymentMethod", de: order.paymentMethod, para: metodo } });
    order = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
  }

  if (metodo !== MetodoPagamento.PIX) return { order, trocou, pixCopyPaste: undefined };
  if (pixAindaVale(order)) return { order, trocou, pixCopyPaste: order.pixQrCode! };
  await conferirAntesDePagar(order.id);
  const payment = await gerarPixDoPedido(order, order.mercadoPagoPaymentId || undefined);
  if (!payment.qrCode) throw new Error("O Mercado Pago não devolveu o código Pix.");
  return { order, trocou, pixCopyPaste: payment.qrCode };
}
