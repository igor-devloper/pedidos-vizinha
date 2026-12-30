import assert from "node:assert/strict";
import test from "node:test";
import { comTaxa } from "../lib/painel/formato";
import { pagamentoDoPedido } from "../lib/painel/pedidos";
import { calculatePaymentAmounts } from "../lib/pedidos";

const base = { status: "PAGO" as const, provisao: 10.1, total: 100, metodo: "PIX" as const, cobrado: 101, saldoCobrado: null, saldoPagoEm: null };

test("pedido pago: recebido e provisão sem a taxa, comprovante com ela", () => {
  const { pagamento, provisao } = pagamentoDoPedido(base);
  assert.deepEqual([pagamento.pago, pagamento.saldo, pagamento.segundaMetade, provisao], [100, 0, 0, 10]);
  assert.equal(pagamento.pagoComTaxa, 101);
});

test("metade paga: o que entrou mais o que falta dá o total do pedido", () => {
  const { pagamento, provisao } = pagamentoDoPedido({ ...base, cobrado: 50.5, provisao: 5.05 });
  assert.deepEqual([pagamento.pago, pagamento.saldo, pagamento.segundaMetade, provisao], [50, 50, 50, 5]);
});

test("pendente não entrou; cancelado só conta se foi pago", () => {
  const pendente = pagamentoDoPedido({ ...base, status: "PENDENTE", provisao: 0, cobrado: 50.5 }).pagamento;
  assert.deepEqual([pendente.pago, pendente.cobrado, pendente.saldo, pendente.segundaMetade], [0, 50, 100, 50]);
  assert.equal(pagamentoDoPedido({ ...base, status: "CANCELADO", provisao: 0 }).pagamento.pago, 0);
  assert.equal(pagamentoDoPedido({ ...base, status: "CANCELADO" }).pagamento.pago, 100);
});

test("em qualquer forma de pagamento, tudo pago dá o total exato e a edição devolve o valor cobrado", () => {
  for (const id of ["PIX", "CARTAO_CREDITO", "CARTAO_DEBITO"] as const) for (const total of [52.5, 77.77, 105, 155, 333.33, 5000]) {
    const inteiro = calculatePaymentAmounts(total, 100, id);
    const metade = calculatePaymentAmounts(total, 50, id);
    assert.equal(pagamentoDoPedido({ ...base, metodo: id, total, cobrado: inteiro.totalToCharge }).pagamento.pago, total);
    const duas = pagamentoDoPedido({ ...base, metodo: id, total, cobrado: metade.totalToCharge, saldoCobrado: inteiro.totalToCharge - metade.totalToCharge, saldoPagoEm: new Date() });
    assert.deepEqual([duas.pagamento.pago, duas.pagamento.saldo], [total, 0]);
    assert.equal(comTaxa(total, inteiro.feePercent), inteiro.totalToCharge);
  }
});
