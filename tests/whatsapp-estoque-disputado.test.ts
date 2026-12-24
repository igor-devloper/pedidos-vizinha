import assert from "node:assert/strict";
import test from "node:test";

import { applyStock, type AgentProduct } from "../services/whatsapp-bot/src/agent/cart.js";
import type { StoreInfo } from "../services/whatsapp-bot/src/agent/site-api.js";
import type { DraftState } from "../services/whatsapp-bot/src/agent/state.js";
import { stockShortage } from "../services/whatsapp-bot/src/agent/stock-notice.js";
import { decideReminder, decideStockNotice, type ReminderCandidate } from "../services/whatsapp-bot/src/order-reminders.js";

const NOW = new Date("2026-12-24T11:40:00-03:00");
const ago = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000);
const cento = {
  id: "cento", nome: "Cento", descricao: "", preco: "50", descontoPercentual: "0", categoria: "CENTO", emPromocao: false,
  totalUnidades: 50, maxTiposSalgado: 2, permitePagamentoParcial: true, saboresSugeridos: ["Coxinha", "Risole misto", "Churros"], comboItens: [],
  antecedenciaMinimaHoras: null, precisaSelecaoDeTipos: true, minQuantity: 50, allowsMultiple: true, saboresIndisponiveis: [],
} as AgentProduct;
const estoque = (coxinha: number) => applyStock([cento], { esgotados: coxinha ? ["Churros"] : ["Churros", "Coxinha"], livres: { coxinha, "risole misto": 80, churros: 0 } });
const line = (quantidade = 25) => ({ productId: "cento", quantity: 1, requestedUnits: 50, selectedItems: [{ tipo: "Coxinha", quantidade }, { tipo: "Risole misto", quantidade: 25 }] });
const cliente = (patch: Partial<DraftState> = {}, idle = 3): ReminderCandidate => ({
  draft: {
    id: "b", customerName: "Ana Lima", stage: "AWAITING_CONFIRMATION", status: "ACTIVE", summarySentAt: ago(idle - 1).toISOString(), orderId: null,
    scheduledAt: new Date("2026-12-24T16:00:00-03:00").toISOString(), fulfillmentType: "PICKUP", paymentMethod: "PIX", paymentPercentage: 100, items: [line()], ...patch,
  } as DraftState,
  order: null, sent: [],
  messages: [{ kind: "in", content: "100% pix", createdAt: ago(idle) }, { kind: "out", content: "Está tudo certo?", createdAt: ago(idle - 1) }],
});

test("25 coxinhas, dois clientes: quem só viu o resumo é avisado quando o outro fecha", () => {
  assert.equal(decideStockNotice(cliente(), estoque(25), NOW), null);
  const notice = decideStockNotice(cliente(), estoque(0), NOW)!;
  assert.equal(notice.kind, "estoque");
  assert.match(notice.texts[0], /^Ana, um aviso/);
  assert.match(notice.texts[0], /\*Coxinha\*: acabou/);
  assert.match(notice.texts[0], /Ainda temos: Risole misto \(80\)\./);
  assert.doesNotMatch(notice.texts[0], /Churros/);
  // Uma vez só.
  assert.equal(decideStockNotice({ ...cliente(), sent: [{ kind: "estoque", anchor: notice.anchor, step: 1, sentAt: ago(1) }] }, estoque(0), NOW), null);
});

test("sobrou menos do que ele pediu", () => {
  assert.match(decideStockNotice(cliente(), estoque(10), NOW)!.texts[0], /você pediu 25 e agora só temos 10/);
});

test("não avisa quem já fechou, quem desistiu, quem acabou de escrever nem quem ainda não viu o resumo", () => {
  const base = cliente();
  const order = { id: "o", code: "X", amount: 50, createdAt: ago(1), pix: "p", pixExpiresAt: null, checkoutUrl: null };
  assert.equal(decideStockNotice({ ...base, order }, estoque(0), NOW), null);
  assert.equal(decideStockNotice(cliente({ stage: "COLLECTING", summarySentAt: null }), estoque(0), NOW), null);
  assert.equal(decideStockNotice({ ...base, messages: [...base.messages, { kind: "in", content: "sim", createdAt: ago(0) }] }, estoque(0), NOW), null);
  assert.equal(decideStockNotice({ ...base, messages: [{ ...base.messages[0], content: "não quero mais" }, base.messages[1]] }, estoque(0), NOW), null);
});

test("lembrete nunca convida a fechar o que acabou", () => {
  const info = {} as StoreInfo;
  const parado = cliente({ stage: "COLLECTING", summarySentAt: null }, 40);
  const reminder = decideReminder(parado, estoque(0), info, NOW)!;
  assert.equal(reminder.kind, "estoque");
  assert.doesNotMatch(reminder.texts[0], /responder \*sim\*/);
  assert.equal(decideReminder({ ...parado, sent: [{ kind: "estoque", anchor: reminder.anchor, step: 1, sentAt: ago(20) }] }, estoque(0), info, NOW), null);
});

test("soma o mesmo salgado de itens diferentes; sem controle de estoque não falta nada", () => {
  assert.deepEqual(stockShortage(estoque(40), [line(), line()]), [{ tipo: "Coxinha", pedido: 50, livre: 40 }]);
  assert.deepEqual(stockShortage([cento], [line(9999)]), []);
});
