import assert from "node:assert/strict";
import { generateKeyPairSync, verify } from "node:crypto";
import test from "node:test";

import { valoresDoOrder } from "../lib/painel/pedidos";
import { esconderChave, normalizarChave } from "../lib/provisao/chave";
import { separarItens, textoDoAviso } from "../lib/provisao/envio";
import { assinar, envioConfigurado, lerSituacao, montarCorpo } from "../lib/provisao/mercado-pago";

test("chave Pix: formato do Mercado Pago e recusa de número errado", () => {
  assert.equal(normalizarChave("CPF", "11144477735"), "111.444.777-35");
  assert.equal(normalizarChave("CPF", "111.444.777-36"), null);
  assert.equal(normalizarChave("CPF", "111.111.111-11"), null);
  assert.equal(normalizarChave("CNPJ", "11222333000181"), "11.222.333/0001-81");
  assert.equal(normalizarChave("CNPJ", "11222333000182"), null);
  assert.equal(normalizarChave("PHONE", "(83) 90000-0000"), "+5583900000000");
  assert.equal(normalizarChave("PHONE", "+55 83 90000-0000"), "+5583900000000");
  assert.equal(normalizarChave("PHONE", "90000-0000"), null);
  assert.equal(normalizarChave("EMAIL", " Loja@Teste.com "), "loja@teste.com");
  assert.equal(normalizarChave("PIX_CODE", "abc"), null);
  assert.equal(esconderChave("111.444.777-35"), "•••7735");
  assert.equal(esconderChave("loja@teste.com"), "lo•••@teste.com");
});

test("assinatura Ed25519 do corpo exato, com a chave privada escrita em uma linha só", () => {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  process.env.MERCADO_PAGO_ACCESS_TOKEN = "teste";
  process.env.MP_PAYOUTS_PRIVATE_KEY = "errada";
  assert.equal(envioConfigurado(), false);
  process.env.MP_PAYOUTS_PRIVATE_KEY = String(privateKey.export({ type: "pkcs8", format: "pem" })).replace(/\n/g, "\\n");
  assert.equal(envioConfigurado(), true);
  const corpo = montarCorpo({ id: "3f1b0c52-8a55-4d4e-9d5b-0c6c0b1f2a3d", valor: 46.25, tipoChave: "EMAIL", chave: "loja@teste.com" });
  assert.ok(verify(null, Buffer.from(corpo), publicKey, Buffer.from(assinar(corpo), "base64")));
  const { external_reference, transactions } = JSON.parse(corpo);
  assert.match(external_reference, /^[\w-]{1,50}$/);
  assert.deepEqual([transactions.length, transactions[0].amount, transactions[0].pix], [1, { currency: "BRL", value: 46.25 }, { type: "EMAIL", chave: "loja@teste.com" }]);
});

test("situação: na dúvida, ninguém envia de novo", () => {
  assert.equal(lerSituacao("success", "accredited").tipo, "concluido");
  assert.equal(lerSituacao("processed", "approved").tipo, "concluido");
  for (const [status, detalhe] of [["success", "in_progress"], ["approved", ""], ["transaction_in_process", "pending_bank"], ["novidade", ""]]) {
    assert.equal(lerSituacao(status, detalhe).tipo, "andamento");
  }
  assert.equal(lerSituacao("rejected", "insufficient_funds").tipo, "falhou");
  assert.equal(lerSituacao("error", "invalid_chave_pix").tipo, "falhou");
  // "failed" também aparece quando o Mercado Pago só não consegue mostrar a situação.
  for (const [status, detalhe] of [["error", "failed"], ["error", "downstream_service_unavailable"], ["rejected", "review_manual"]]) {
    assert.equal(lerSituacao(status, detalhe).tipo, "duvida");
  }
});

test("separa dos mais antigos até o valor pedido", () => {
  const pendentes = [{ chave: "c:1", valor: 0.4 }, { chave: "s:2", valor: 5 }, { chave: "c:3", valor: 7.1 }];
  assert.deepEqual(separarItens(pendentes, 1), [{ chave: "c:1", valor: 0.4 }, { chave: "s:2", valor: 0.6 }]);
  assert.deepEqual(separarItens(pendentes), pendentes);
});

test("segunda metade paga depois da transferência: só ela fica pendente; cancelado não conta", () => {
  const order = {
    id: "1", status: "PAID", totalAmount: 100, paymentMethod: "PIX", chargedAmount: 50.5, saldoTotalCobrado: null, saldoPagoAt: null, provisionAmount: 5.05, provisionTransferred: 0,
  } as unknown as Parameters<typeof valoresDoOrder>[0];
  const pendente = (patch: object) => valoresDoOrder({ ...order, ...patch }).provisao.pendente;
  assert.equal(pendente({}), 5);
  assert.equal(pendente({ provisionTransferred: 5 }), 0);
  const quitado = { saldoTotalCobrado: 50.49, saldoPagoAt: new Date(), provisionAmount: 10.1, provisionTransferred: 5 };
  assert.equal(pendente(quitado), 5);
  assert.equal(pendente({ ...quitado, status: "CANCELLED" }), 0);
});

test("aviso não mostra a chave inteira e diz que o valor continua pendente quando falha", () => {
  const envio = { valor: 46.2, chave: "111.444.777-35", motivo: "Faltou saldo." } as unknown as Parameters<typeof textoDoAviso>[0];
  for (const status of ["CONCLUIDO", "FALHOU", "VERIFICAR"]) assert.ok(!textoDoAviso({ ...envio, status }).includes("111.444"));
  assert.match(textoDoAviso({ ...envio, status: "FALHOU" }), /Faltou saldo\.[^]*continua pendente/);
});
