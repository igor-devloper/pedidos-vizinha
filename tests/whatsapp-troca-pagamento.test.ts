import assert from "node:assert/strict";
import test from "node:test";

import { motivoParaNaoTrocar, pixAindaVale } from "../lib/troca-pagamento-regras";
import { claimsPaymentChange, writesPixKey } from "../services/whatsapp-bot/src/agent/facts.js";
import { executeTool, type ToolDeps } from "../services/whatsapp-bot/src/agent/tools.js";
import { requestPaymentChange } from "../services/whatsapp-bot/src/internal-order-client.js";

const LINK = "https://loja.test/checkout/order/o1";
function harness(resposta: { ok: boolean; status: number; data: unknown }, fala = "vou fazer no pix") {
  let draft = { id: "d", phone: "5583999990000", items: [], stage: "ORDER_CREATED", status: "AWAITING_PAYMENT", orderId: "o1", paymentMethod: "CARTAO_CREDITO", paymentPercentage: 100 } as never as ReturnType<ToolDeps["getDraft"]>;
  const owner: string[] = []; const sent: string[] = []; const trocas: string[] = [];
  const deps = {
    products: [], getDraft: () => draft, patchDraft: async (patch: object) => (draft = { ...draft, ...patch }), send: async (text: string) => { sent.push(text); },
    api: { changePayment: async (_id: string, method: string) => { trocas.push(method); return resposta; } }, notifyOwner: async (text: string) => { owner.push(text); }, lastCustomerText: () => fala, now: () => new Date(),
  } as never as ToolDeps;
  return { sent, owner, trocas, get draft() { return draft; }, run: (name: string, args = {}) => executeTool(name, args, deps) };
}
const pedido = (paymentMethod: string, chargedAmount: string) => ({ id: "o1", code: "C1", chargedAmount, paymentMethod });

test("cartão para Pix com o pedido criado: troca e manda o código, não o link antigo", async () => {
  const h = harness({ ok: true, status: 200, data: { changed: true, order: pedido("PIX", "101"), pixCopyPaste: "000201PIX***" } });
  const result = await h.run("definir_pagamento", { forma: "pix", percentual: 100 });
  assert.equal(result.ok, true);
  assert.deepEqual(h.trocas, ["PIX"]);
  assert.match(h.sent[0], /troquei o pedido \*#C1\* para Pix/);
  assert.match(h.sent[0].replace(/\s/g, " "), /R\$ 101,00/);
  assert.equal(h.sent[1], "000201PIX***");
  assert.equal(h.draft.paymentMethod, "PIX");
  assert.equal(h.draft.stage, "ORDER_CREATED");
  assert.equal(h.draft.orderId, "o1");
});

test("site que devolve o pagamento antigo, recusa ou falha: nada é enviado nem dado como trocado", async () => {
  for (const resposta of [
    { ok: true, status: 200, data: { order: pedido("CARTAO_CREDITO", "104.99"), checkoutUrl: LINK } },
    { ok: false, status: 409, data: { error: "Esse pedido já está pago." } },
    { ok: false, status: 502, data: null },
  ]) {
    const h = harness(resposta);
    assert.equal((await h.run("definir_pagamento", { forma: "pix" })).ok, false);
    assert.deepEqual(h.sent, []);
    assert.equal(h.owner.length, resposta.status === 409 ? 0 : 1);
    assert.equal(h.draft.paymentMethod, "CARTAO_CREDITO");
  }
});

test("com o pedido criado, mudar o percentual ou pedir resumo não mexe no pedido", async () => {
  const h = harness({ ok: true, status: 200, data: null });
  assert.equal((await h.run("definir_pagamento", { forma: "pix", percentual: 50 })).ok, false);
  assert.match(String((await h.run("ver_resumo")).instrucao), /definir_pagamento/);
  assert.deepEqual(h.trocas, []);
});

test("só troca pedido sem pagamento e sem cobrança em aberto", () => {
  const base = { status: "PENDING", paymentMethod: "CARTAO_CREDITO", mercadoPagoPaymentId: null, mercadoPagoStatusDetail: null };
  assert.equal(motivoParaNaoTrocar(base, "PIX"), null);
  assert.equal(motivoParaNaoTrocar({ ...base, mercadoPagoPaymentId: "1", mercadoPagoStatusDetail: "cc_rejected_other_reason" }, "PIX"), null);
  assert.match(String(motivoParaNaoTrocar({ ...base, mercadoPagoPaymentId: "1", mercadoPagoStatusDetail: "pending_contingency" }, "PIX")), /cobrança em aberto/);
  assert.match(String(motivoParaNaoTrocar({ ...base, paymentMethod: "PIX", mercadoPagoPaymentId: "1" }, "CARTAO_CREDITO")), /cobrança em aberto/);
  assert.equal(motivoParaNaoTrocar({ ...base, paymentMethod: "PIX", mercadoPagoPaymentId: "1" }, "PIX"), null);
  assert.match(String(motivoParaNaoTrocar({ ...base, status: "PAID" }, "PIX")), /já está pago/);
  assert.match(String(motivoParaNaoTrocar({ ...base, status: "CANCELLED" }, "PIX")), /cancelado/);
  const agora = new Date("2026-12-24T16:00:00Z");
  assert.equal(pixAindaVale({ pixQrCode: "x", pixExpirationDate: new Date("2026-12-24T17:00:00Z") }, agora), true);
  assert.equal(pixAindaVale({ pixQrCode: "x", pixExpirationDate: new Date("2026-12-24T16:03:00Z") }, agora), false);
  assert.equal(pixAindaVale({ pixQrCode: null, pixExpirationDate: null }, agora), false);
});

test("reconhece a promessa falsa de troca que saiu no dia", () => {
  assert.equal(claimsPaymentChange("Pronto, alterei para o Pix!"), true);
  assert.equal(claimsPaymentChange("é só acessar o link de pagamento que gerei agorinha"), false);
  assert.equal(claimsPaymentChange("Assim que o pagamento for confirmado, eu aviso por aqui."), false);
});

test("pede a troca ao site com a forma escolhida", async () => {
  let body = "";
  await requestPaymentChange("https://loja.test", ["k"], "d1", "PIX", (async (_url: string, init: RequestInit) => { body = String(init.body); return new Response("{}"); }) as never);
  assert.deepEqual(JSON.parse(body), { draftId: "d1", changePaymentTo: "PIX" });
});

test("quem diz que já pagou não recebe outra cobrança; 'não paguei ainda' recebe", async () => {
  const troca = { ok: true, status: 200, data: { changed: true, order: pedido("PIX", "101"), pixCopyPaste: "PIX" } };
  for (const [fala, trocas] of [["já paguei no pix", 0], ["segue o comprovante do pix", 0], ["não paguei ainda, quero no pix", 1], ["vou pagar no pix", 1]] as const) {
    const h = harness(troca, fala);
    await h.run("definir_pagamento", { forma: "pix" });
    assert.equal(h.trocas.length, trocas, fala);
  }
});

test("chave Pix escrita pelo modelo é barrada; conversa normal sobre Pix passa", () => {
  for (const reply of ["Chave Pix: `123.456.789-00` (CPF)", "Segue a chave Pix:\n`00020126580014br.gov.bcb.pix...`", "A chave é 12.345.678/0001-90", "Chave Pix: *83999990000*", "Chave Pix (e-mail): loja@exemplo.com"]) assert.equal(writesPixKey(reply), true, reply);
  for (const reply of ["Prefere Pix ou cartão?", "O código Pix sai depois que você confirmar o resumo.", "Pedido *#CMY1QFYVEBE18*: retirada às 17h", "Copie o código da próxima mensagem: ele vale 2 horas.", "Contato: 558396114446. Total: R$ 101,00"]) assert.equal(writesPixKey(reply), false, reply);
});
