import assert from "node:assert/strict";
import test from "node:test";

import { chaveDoPixDoSaldo, pixAnteriorDoSaldo, reaproveitaPixDoSaldo } from "../lib/saldo-pix";

const pedido = { mercadoPagoPaymentId: "195", saldoPaymentId: null as string | null, saldoPreferenceId: "pref-1" };

test("a chave da segunda metade é própria, estável, e muda com Pix vencido ou cobrança nova", () => {
  const primeira = chaveDoPixDoSaldo(pedido);
  assert.match(primeira, /^saldo-[0-9a-f]{16}$/);
  assert.equal(chaveDoPixDoSaldo(pedido), primeira);
  assert.notEqual(chaveDoPixDoSaldo({ ...pedido, saldoPaymentId: "200" }), primeira);
  assert.notEqual(chaveDoPixDoSaldo({ ...pedido, saldoPreferenceId: "pref-2" }), primeira);
});

test("pedido marcado pelo erro antigo (mesmo id nas duas metades) começa um Pix novo", () => {
  assert.equal(pixAnteriorDoSaldo({ ...pedido, saldoPaymentId: "195" }), null);
  assert.equal(pixAnteriorDoSaldo({ ...pedido, saldoPaymentId: "200" }), "200");
});

test("só reaproveita Pix da mesma cobrança, mesmo valor e ainda válido", () => {
  const agora = new Date("2026-12-24T18:00:00Z");
  const pix = { status: "pending", transaction_amount: 20.2, external_reference: "cart-X-saldo", date_of_expiration: "2026-12-25T18:00:00.000-00:00" };
  const ok = (patch: object) => reaproveitaPixDoSaldo({ ...pix, ...patch }, "cart-X-saldo", 20.2, agora);
  assert.equal(ok({}), true);
  assert.equal(ok({ status: "approved", date_of_expiration: "2026-12-24T10:00:00Z" }), true);
  assert.equal(ok({ date_of_expiration: "2026-12-24T18:03:00Z" }), false);
  assert.equal(ok({ status: "cancelled" }), false);
  assert.equal(ok({ transaction_amount: 30 }), false);
  assert.equal(ok({ status: "approved", external_reference: "cart-X" }), false);
});
