import { createHash } from "node:crypto";

type PagamentoSaldo = { status: string; transaction_amount?: number; date_of_expiration?: string | null; external_reference?: string };
type PedidoSaldo = { saldoPaymentId: string | null; mercadoPagoPaymentId: string | null; saldoPreferenceId: string | null };

/** O Pix que já foi gerado para a segunda metade. O id do primeiro pagamento gravado ali é resto de um erro antigo. */
export function pixAnteriorDoSaldo(order: PedidoSaldo) {
  return order.saldoPaymentId && order.saldoPaymentId !== order.mercadoPagoPaymentId ? order.saldoPaymentId : null;
}

/**
 * Chave de repetição do Pix da segunda metade. Sem ela, o Mercado Pago recebia a mesma chave da primeira metade e
 * devolvia o Pix antigo, já pago: o cliente via "aprovado" sem pagar e o pedido pronto voltava para a produção.
 */
export function chaveDoPixDoSaldo(order: PedidoSaldo) {
  const base = `${order.saldoPreferenceId ?? ""}|${pixAnteriorDoSaldo(order) ?? "primeiro"}`;
  return `saldo-${createHash("sha256").update(base).digest("hex").slice(0, 16)}`;
}

/** O Pix anterior ainda serve: já foi pago, ou espera pagamento, no mesmo valor e dentro da validade. */
export function reaproveitaPixDoSaldo(payment: PagamentoSaldo, referencia: string, valor: number, agora = new Date()) {
  if (payment.external_reference !== referencia || Math.abs((payment.transaction_amount ?? 0) - valor) > 0.01) return false;
  if (payment.status === "approved") return true;
  if (payment.status !== "pending" && payment.status !== "in_process") return false;
  // Com menos de 5 minutos de validade é melhor gerar outro.
  return !payment.date_of_expiration || new Date(payment.date_of_expiration).getTime() > agora.getTime() + 5 * 60_000;
}
