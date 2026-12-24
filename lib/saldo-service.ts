import { Prisma } from "@prisma/client";

import { prisma } from "@/lib/db";
import { recordOrderEvent } from "@/lib/order-audit";
import { calculatePaymentAmounts } from "@/lib/pedidos";

// Segunda metade recebida por fora (Pix direto, dinheiro). Com `saldoPagoAt` preenchido, o aviso de "pronto"
// não cobra mais o cliente, o link do saldo para de aceitar pagamento e o motoboy vê "Pago".

const MANUAL = "manual-saldo";
const centavos = (valor: number) => Number(valor.toFixed(2));

type Alvo = { id: string; tabela: "Order" | "Pedido" };

type Situacao = {
  status: string;
  cancelado: boolean;
  /** Quanto falta para completar o total, já com a taxa da forma de pagamento. */
  restante: number;
  saldoPagoAt: Date | null;
  /** Só o pedido do carrinho guarda; no pedido simples quem diz é o histórico. */
  saldoPaymentId?: string | null;
  valorPago?: number;
  saldoInitPoint: string | null;
  saldoTotalCobrado: number | null;
  provisionAmount: number;
  provisionTransferredAt: Date | null;
};

async function carregar({ id, tabela }: Alvo, tx: Prisma.TransactionClient): Promise<Situacao> {
  if (tabela === "Order") {
    const order = await tx.order.findUnique({ where: { id } });
    if (!order) throw new Error("Pedido não encontrado.");
    const total = calculatePaymentAmounts(Number(order.totalAmount), 100, order.paymentMethod).totalToCharge;
    return {
      status: order.status,
      cancelado: order.status === "CANCELLED",
      restante: centavos(total - Number(order.chargedAmount)),
      saldoPagoAt: order.saldoPagoAt,
      saldoPaymentId: order.saldoPaymentId,
      saldoInitPoint: order.saldoInitPoint,
      saldoTotalCobrado: order.saldoTotalCobrado === null ? null : Number(order.saldoTotalCobrado),
      provisionAmount: Number(order.provisionAmount),
      provisionTransferredAt: order.provisionTransferredAt,
    };
  }
  const pedido = await tx.pedido.findUnique({ where: { id }, omit: { mpWebhookPayload: true } });
  if (!pedido) throw new Error("Pedido não encontrado.");
  const total = calculatePaymentAmounts(Number(pedido.subtotal), 100, pedido.metodoPagamento).totalToCharge;
  return {
    status: pedido.status,
    cancelado: pedido.status === "CANCELADO",
    restante: centavos(total - Number(pedido.totalCobrado)),
    saldoPagoAt: pedido.saldoPagoAt,
    valorPago: Number(pedido.valorPago ?? 0),
    saldoInitPoint: pedido.saldoInitPoint,
    saldoTotalCobrado: pedido.saldoTotalCobrado === null ? null : Number(pedido.saldoTotalCobrado),
    provisionAmount: Number(pedido.provisionAmount),
    provisionTransferredAt: pedido.provisionTransferredAt,
  };
}

/** Grava só se ninguém mudou o saldo no meio (ex.: o pagamento online caiu no mesmo segundo). */
async function gravar(
  { id, tabela }: Alvo,
  tx: Prisma.TransactionClient,
  saldoPagoAt: Date | null,
  comum: Pick<Prisma.OrderUpdateManyMutationInput, "saldoPagoAt" | "saldoTotalCobrado" | "provisionAmount" | "provisionTransferredAt">,
  saldoPaymentId: string | null,
  valorPago: number,
) {
  const { count } = tabela === "Order"
    ? await tx.order.updateMany({ where: { id, saldoPagoAt }, data: { ...comum, saldoPaymentId } })
    : await tx.pedido.updateMany({ where: { id, saldoPagoAt }, data: { ...comum, valorPago: centavos(valorPago) } });
  if (count === 0) throw new Error("O pagamento deste pedido acabou de mudar. Atualize e confira.");
}

export async function marcarSegundaMetade(alvo: Alvo, paga: boolean) {
  await prisma.$transaction(async (tx) => {
    const atual = await carregar(alvo, tx);
    if (atual.cancelado) throw new Error("Pedido cancelado não pode ser alterado.");
    if (Boolean(atual.saldoPagoAt) === paga) return;

    if (paga) {
      if (atual.restante < 0.01) throw new Error("Este pedido já está todo pago.");
      await gravar(alvo, tx, null, {
        saldoPagoAt: new Date(),
        saldoTotalCobrado: atual.restante,
        // A mesma provisão de 10% dos outros pagamentos.
        provisionAmount: centavos(atual.provisionAmount + atual.restante * 0.1),
        provisionTransferredAt: null,
      }, `${MANUAL}-${alvo.id}`, (atual.valorPago ?? 0) + atual.restante);
    } else {
      const marcacao = await tx.orderEvent.findFirst({
        where: { orderId: alvo.id, metadata: { path: ["paymentKind"], equals: "MANUAL_BALANCE" } },
        orderBy: { createdAt: "desc" },
      });
      const manual = alvo.tabela === "Order" ? atual.saldoPaymentId?.startsWith(MANUAL) : marcacao?.event === "PAYMENT_APPROVED";
      if (!manual) throw new Error("Esta parte foi paga pelo link. Não dá para desmarcar pelo painel.");
      const antes = marcacao?.metadata as { provisaoAntes?: number; repassadaAntes?: string | null } | undefined;
      await gravar(alvo, tx, atual.saldoPagoAt, {
        saldoPagoAt: null,
        // Com link já criado, o valor cobrado nele continua valendo.
        saldoTotalCobrado: atual.saldoInitPoint ? atual.saldoTotalCobrado : null,
        ...(typeof antes?.provisaoAntes === "number"
          ? { provisionAmount: antes.provisaoAntes, provisionTransferredAt: antes.repassadaAntes ? new Date(antes.repassadaAntes) : null }
          : {}),
      }, null, Math.max(0, (atual.valorPago ?? 0) - (atual.saldoTotalCobrado ?? 0)));
    }

    await recordOrderEvent(
      {
        orderId: alvo.id,
        event: paga ? "PAYMENT_APPROVED" : "PAYMENT_CANCELLED",
        source: "ADMIN",
        previousStatus: atual.status,
        newStatus: atual.status,
        metadata: {
          entityType: alvo.tabela,
          paymentKind: "MANUAL_BALANCE",
          valor: paga ? atual.restante : atual.saldoTotalCobrado,
          provisaoAntes: atual.provisionAmount,
          repassadaAntes: atual.provisionTransferredAt?.toISOString() ?? null,
        },
      },
      tx,
    );
  });
}
