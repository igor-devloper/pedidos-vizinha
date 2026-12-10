/**
 * Decide se um evento de pagamento do Mercado Pago pode mudar o status de um
 * pedido que já existe.
 *
 * Regra de ouro: um pedido pago nunca é cancelado por causa de OUTRA tentativa
 * de pagamento (PIX antigo que expirou, cartão recusado, nova tentativa em
 * andamento). Só o próprio pagamento aprovado pode ser estornado.
 *
 * Função pura: sem banco, sem rede. Serve ao pedido do carrinho (Order) e à
 * encomenda (Pedido), por isso trabalha com nomes neutros.
 */

export type PaymentTransitionInput = {
  /** Status atual do pedido, já normalizado: "PENDING" | "PAID" | "CANCELLED" | "FINISHED". */
  current: "PENDING" | "PAID" | "CANCELLED" | "FINISHED";
  /** Id do pagamento que o pedido tem gravado hoje (pode não ter nenhum). */
  currentPaymentId?: string | null;
  /** Id do pagamento do evento que acabou de chegar. */
  paymentId: string;
  /** Status do pagamento no Mercado Pago. */
  paymentStatus: string;
};

export type PaymentTransition =
  | { change: true; next: "PENDING" | "PAID" | "CANCELLED"; reason: string }
  | { change: false; reason: string };

const CANCEL_STATUSES = ["cancelled", "refunded", "charged_back"];
const REFUND_STATUSES = ["refunded", "charged_back"];

export function decidePaymentTransition(input: PaymentTransitionInput): PaymentTransition {
  const { current, currentPaymentId, paymentId, paymentStatus } = input;
  const samePayment = Boolean(currentPaymentId) && String(currentPaymentId) === String(paymentId);

  if (paymentStatus === "approved") {
    return current === "PAID" || current === "FINISHED"
      ? { change: false, reason: "pedido já pago" }
      : { change: true, next: "PAID", reason: "pagamento aprovado" };
  }

  const cancels = CANCEL_STATUSES.includes(paymentStatus);

  if (current === "PAID" || current === "FINISHED") {
    // Pedido já pago/aceito/pronto/entregue: só um estorno do MESMO pagamento cancela.
    if (samePayment && REFUND_STATUSES.includes(paymentStatus)) {
      return { change: true, next: "CANCELLED", reason: "pagamento original estornado" };
    }
    return { change: false, reason: "pedido já pago: evento de outra tentativa ignorado" };
  }

  if (current === "PENDING") {
    if (!cancels) return { change: false, reason: "pagamento ainda não concluído" };
    // Uma tentativa antiga que expirou não pode cancelar o pedido se já existe outra tentativa.
    if (currentPaymentId && !samePayment) {
      return { change: false, reason: "tentativa de pagamento antiga ignorada" };
    }
    return { change: true, next: "CANCELLED", reason: "pagamento cancelado/expirado" };
  }

  // CANCELLED: uma nova tentativa (cartão recusado, PIX novo) reabre o pedido para pagar.
  if (!cancels && !samePayment) {
    return { change: true, next: "PENDING", reason: "nova tentativa de pagamento" };
  }
  return { change: false, reason: "pedido já cancelado" };
}
