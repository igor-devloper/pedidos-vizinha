import assert from "node:assert/strict";
import test from "node:test";
import { asksForNewOrder, claimsOrderChange, customerOrdersNotice, existingOrderReply, mentionsExistingOrder, orderLines, type CustomerOrder } from "../services/whatsapp-bot/src/agent/customer-orders";
import { mergeInboundJobs } from "../services/whatsapp-bot/src/agent/merge-jobs";
import { quotedText } from "../services/whatsapp-bot/src/quoted-message";

const pedido: CustomerOrder = {
  code: "TESTE12345", status: "PAID", scheduledAt: "2026-12-31T17:40:00Z", fulfillmentType: "DELIVERY",
  deliveryAddress: "Rua das Acácias, 10", deliveryNeighborhood: "Centro", total: 105, paymentPercentage: 100, saldoPago: false,
  itens: [{ nome: "Cento", quantidade: 100, sabores: [{ tipo: "Coxinha", quantidade: 80 }, { tipo: "Bolinha de queijo", quantidade: 20 }] }],
};

test("o pedido aparece com dia, horário da loja, sabores e pagamento", () => {
  const [line] = orderLines([pedido]);
  assert.match(line, /#TESTE12345 \| quinta-feira, 31\/12 às 17:40 \| entrega em Rua das Acácias, 10, Centro \| 80 Coxinha, 20 Bolinha de queijo/);
  assert.match(line, /confirmado, 100% pago/);
  assert.match(orderLines([{ ...pedido, status: "PENDING" }])[0], /AGUARDANDO PAGAMENTO/);
  assert.match(orderLines([{ ...pedido, paymentPercentage: 50 }])[0], /50% pago/);
});

test("reconhece quem fala de um pedido já feito", () => {
  for (const fala of ["Já fiz o pedido para o dia 31", "ja paguei", "queria mudar meu pedido", "fiz um pedido no site"]) assert.equal(mentionsExistingOrder(fala), true, fala);
  for (const fala of ["Oi, boa tarde", "quero 100 coxinhas", "quero fazer um pedido", "queria fazer meu pedido", "vou fazer outro pedido", "tem pastel?"]) assert.equal(mentionsExistingOrder(fala), false, fala);
});

test("caso real: recomeçar a venda é barrado; confirmar o pedido não", () => {
  assert.equal(asksForNewOrder("Para o dia 31 está tudo certo.\n\nSó me confirme: qual horário você quer para a retirada ou entrega, e o que vai querer pedir?"), true);
  assert.equal(asksForNewOrder("Vai querer quantos salgadinhos ou centos para amanhã? Quantos centos você quer?"), true);
  assert.equal(asksForNewOrder("Seu pedido está confirmado para quinta às 17:40 😊 Quer mudar alguma coisa nele?"), false);
  assert.equal(asksForNewOrder("A Vizinha já vai ver a troca e te responde por aqui."), false);
  assert.equal(asksForNewOrder(existingOrderReply([pedido])), false);
});

test("o bot não pode dizer que mudou o pedido pronto", () => {
  assert.equal(claimsOrderChange("Prontinho, troquei a bolinha pelo pastel!"), true);
  assert.equal(claimsOrderChange("A Vizinha vai confirmar a troca por aqui."), false);
});

test("sem pedido não há aviso; com pedido o aviso manda chamar a Vizinha", () => {
  assert.equal(customerOrdersNotice("oi", []), null);
  assert.match(customerOrdersNotice("Já fiz o pedido", [pedido])!, /JÁ FEZ[\s\S]*TESTE12345[\s\S]*chamar_humano/);
});

test("lê a mensagem citada na resposta e a mantém ao juntar mensagens", () => {
  const content = { extendedTextMessage: { text: "Já fiz o pedido", contextInfo: { quotedMessage: { conversation: "✅ *PEDIDO CONFIRMADO*\n\n#1" } } } };
  assert.equal(quotedText(content), "✅ *PEDIDO CONFIRMADO* #1");
  assert.equal(quotedText({ conversation: "oi" }), undefined);
  assert.equal(quotedText(null), undefined);
  const job = { instanceId: "i", remoteJid: "r", messageId: "1", receivedAt: "" };
  assert.equal(mergeInboundJobs([{ ...job, text: "a", quotedText: "Q" }, { ...job, text: "b" }]).quotedText, "Q");
});
