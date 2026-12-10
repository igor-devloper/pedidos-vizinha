import assert from "node:assert/strict";
import test from "node:test";

import { decidePaymentTransition } from "../lib/order-payment-transition";

const base = { currentPaymentId: "100", paymentId: "100" };

test("pedido pago não é cancelado por PIX antigo que expirou", () => {
  const r = decidePaymentTransition({ ...base, current: "PAID", paymentId: "200", paymentStatus: "cancelled" });
  assert.equal(r.change, false);
});

test("pedido pago não volta para pendente por nova tentativa em andamento", () => {
  for (const paymentStatus of ["pending", "in_process", "rejected"]) {
    const r = decidePaymentTransition({ ...base, current: "PAID", paymentId: "200", paymentStatus });
    assert.equal(r.change, false, paymentStatus);
  }
});

test("pedido pago também não é cancelado quando o evento é do mesmo pagamento e só 'cancelled'", () => {
  const r = decidePaymentTransition({ ...base, current: "PAID", paymentStatus: "cancelled" });
  assert.equal(r.change, false);
});

test("estorno do próprio pagamento aprovado cancela o pedido", () => {
  const r = decidePaymentTransition({ ...base, current: "PAID", paymentStatus: "refunded" });
  assert.deepEqual({ change: r.change, next: r.change ? r.next : null }, { change: true, next: "CANCELLED" });
});

test("estorno de outra tentativa não cancela pedido pago", () => {
  const r = decidePaymentTransition({ ...base, current: "PAID", paymentId: "999", paymentStatus: "refunded" });
  assert.equal(r.change, false);
});

test("pedido pendente cancela quando o PIX atual expira", () => {
  const r = decidePaymentTransition({ ...base, current: "PENDING", paymentStatus: "cancelled" });
  assert.equal(r.change && r.next, "CANCELLED");
});

test("pedido pendente com nova tentativa ignora o cancelamento da tentativa antiga", () => {
  const r = decidePaymentTransition({ ...base, current: "PENDING", paymentId: "50", paymentStatus: "cancelled" });
  assert.equal(r.change, false);
});

test("pedido pendente sem pagamento gravado cancela normalmente", () => {
  const r = decidePaymentTransition({ current: "PENDING", currentPaymentId: null, paymentId: "1", paymentStatus: "cancelled" });
  assert.equal(r.change && r.next, "CANCELLED");
});

test("pedido cancelado reabre com nova tentativa de pagamento e aprova com pagamento aprovado", () => {
  assert.equal(decidePaymentTransition({ ...base, current: "CANCELLED", paymentId: "300", paymentStatus: "in_process" }).change, true);
  const approved = decidePaymentTransition({ ...base, current: "CANCELLED", paymentId: "300", paymentStatus: "approved" });
  assert.equal(approved.change && approved.next, "PAID");
});

test("pagamento aprovado repetido em pedido pago não muda nada", () => {
  assert.equal(decidePaymentTransition({ ...base, current: "PAID", paymentStatus: "approved" }).change, false);
});
