// Regras da troca de pagamento, sem banco, para testar direto.

type PedidoParaTrocar = {
  status: string;
  paymentMethod: string;
  mercadoPagoPaymentId: string | null;
  mercadoPagoStatusDetail: string | null;
};

/** Por que não dá para trocar a forma de pagamento. Null = pode. */
export function motivoParaNaoTrocar(order: PedidoParaTrocar, metodo: string) {
  if (order.status === "CANCELLED") return "Esse pedido foi cancelado.";
  if (order.status !== "PENDING") return "Esse pedido já está pago.";
  if (order.paymentMethod === metodo || !order.mercadoPagoPaymentId) return null;
  if (order.mercadoPagoStatusDetail?.startsWith("cc_rejected")) return null;
  // Cobrança em aberto: se o cliente pagasse a antiga depois da troca, o valor não bateria com o pedido.
  return "Já existe uma cobrança em aberto na forma anterior. A Vizinha precisa fazer essa troca.";
}

/** O código Pix gravado ainda pode ser pago? Sobra de 5 minutos para dar tempo de pagar. */
export function pixAindaVale(order: { pixQrCode: string | null; pixExpirationDate: Date | null }, agora = new Date()) {
  if (!order.pixQrCode) return false;
  return !order.pixExpirationDate || order.pixExpirationDate.getTime() - agora.getTime() > 5 * 60_000;
}
