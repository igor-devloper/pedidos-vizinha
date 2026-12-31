import assert from "node:assert/strict";
import test from "node:test";

import { DEFAULT_OPERATION_SCHEDULE } from "../lib/site-config";
import { buildStoreInfo, describeWeeklyHours } from "../lib/whatsapp-schedule";
import type { AgentProduct } from "../services/whatsapp-bot/src/agent/cart.js";
import type { StoreInfo } from "../services/whatsapp-bot/src/agent/site-api.js";
import type { DraftState } from "../services/whatsapp-bot/src/agent/state.js";
import { decideReminder, type ReminderCandidate } from "../services/whatsapp-bot/src/order-reminders.js";

const at = (iso: string) => new Date(`${iso}-03:00`);
const NOW = at("2026-10-16T14:00:00"); // sexta
const minutesAgo = (minutes: number, now = NOW) => new Date(now.getTime() - minutes * 60_000);

const cento = {
  id: "cento", nome: "Cento", descricao: "", preco: "100", descontoPercentual: "0", categoria: "CENTO", emPromocao: false,
  totalUnidades: 100, maxTiposSalgado: 4, permitePagamentoParcial: true, saboresSugeridos: ["Coxinha"], comboItens: [],
  antecedenciaMinimaHoras: null, precisaSelecaoDeTipos: true, minQuantity: 50, allowsMultiple: true,
} as AgentProduct;

function storeInfo(now: Date, overrides = {}): StoreInfo {
  const schedule = { ...DEFAULT_OPERATION_SCHEDULE, overrides };
  return { ...buildStoreInfo({ now, operationSchedule: schedule, minimumLeadHours: 0 }), allowMultipleOrdersPerSlot: true, weekly: describeWeeklyHours(schedule), deliveryFees: [] };
}

const draft = (patch: Partial<DraftState> = {}) => ({
  id: "d", phone: "5583999990000", customerName: "Maria José", customerEmail: null, stage: "COLLECTING", status: "ACTIVE",
  fulfillmentType: null, scheduledAt: null, deliveryStreet: null, deliveryNumber: null, deliveryNeighborhood: null,
  deliveryReference: null, paymentMethod: null, paymentPercentage: null, orderId: null, summarySentAt: null, lastCustomerMessageAt: null,
  items: [{ productId: "cento", quantity: 1, requestedUnits: 100, selectedItems: [{ tipo: "Coxinha", quantidade: 100 }] }], ...patch,
}) as DraftState;

const chat = (text: string, idle: number, now = NOW): ReminderCandidate["messages"] => [
  { kind: "in", content: text, createdAt: minutesAgo(idle, now) },
  { kind: "out", content: "Retirada ou entrega?", createdAt: minutesAgo(idle - 1, now) },
];
const base = (patch: Partial<ReminderCandidate> = {}): ReminderCandidate => ({ draft: draft(), order: null, messages: chat("100 coxinhas", 40), sent: [], ...patch });
const decide = (candidate: ReminderCandidate, now = NOW, overrides = {}) => decideReminder(candidate, [cento], storeInfo(now, overrides), now);

test("15 minutos parado: lembra o pedido e pede de uma vez tudo o que falta", () => {
  assert.equal(decide(base({ messages: chat("100 coxinhas", 14) })), null);
  const reminder = decide(base())!;
  assert.equal(reminder.step, 1);
  assert.match(reminder.texts[0], /Oi, Maria!/);
  assert.match(reminder.texts[0], /100 Cento/);
  assert.match(reminder.texts[0], /retirada.*entrega.*dia e o horário.*50%.*Pix/s);
  assert.doesNotMatch(reminder.texts[0], /nome|telefone|e-mail/i);
});

test("pedido pronto só esperando o sim", () => {
  const ready = draft({ stage: "AWAITING_CONFIRMATION", fulfillmentType: "PICKUP", scheduledAt: at("2026-10-17T15:00:00").toISOString(), paymentMethod: "PIX", paymentPercentage: 50 });
  assert.match(decide(base({ draft: ready }))!.texts[0], /responder \*sim\*/);
});

test("segundo lembrete 4 horas depois do primeiro, e nunca um terceiro", () => {
  const messages = chat("100 coxinhas", 290);
  const anchor = `rascunho@${messages[0].createdAt.toISOString()}`;
  const first = (minutes: number) => ({ kind: "pedido" as const, anchor, step: 1, sentAt: minutesAgo(minutes) });
  assert.equal(decide(base({ messages, sent: [first(100)] })), null);
  assert.equal(decide(base({ messages, sent: [first(250)] }))!.step, 2);
  assert.equal(decide(base({ messages, sent: [first(250), { ...first(5), step: 2 }] })), null);
});

test("não incomoda: desistiu, Vizinha na conversa, de noite, sem itens, bot ainda não respondeu", () => {
  for (const text of ["Não precisa mais", "não", "Pode cancelar os salgados", "No momento só Natal", "Não, obrigada"]) {
    assert.equal(decide(base({ messages: chat(text, 60) })), null, text);
  }
  assert.equal(decide(base({ messages: [...chat("100 coxinhas", 60), { kind: "out", content: "[Vizinha] Oi", createdAt: minutesAgo(50) }] })), null);
  const night = at("2026-10-16T21:00:00");
  assert.equal(decide(base({ messages: chat("100 coxinhas", 60, night) }), night), null);
  assert.equal(decide(base({ draft: draft({ items: [] }) })), null);
  assert.equal(decide(base({ messages: [{ kind: "in", content: "oi", createdAt: minutesAgo(60) }] })), null);
});

test("'vou ver e te aviso' espera 3 horas e lembra uma vez só", () => {
  assert.equal(decide(base({ messages: chat("Vou ver com meu marido", 60) })), null);
  assert.equal(decide(base({ messages: chat("Vou ver com meu marido", 200) }))!.step, 1);
});

test("o dia escolhido fechou depois: avisa e oferece outros dias abertos", () => {
  const closed = { "2026-10-17": { isOpen: false, openHour: 10, closeHour: 17, note: "Folga" } };
  const reminder = decide(base({ draft: draft({ scheduledAt: at("2026-10-17T15:00:00").toISOString() }) }), NOW, closed)!;
  assert.equal(reminder.clearSchedule, true);
  assert.match(reminder.texts[0], /não dá mais/);
  assert.doesNotMatch(reminder.texts[0], /17\/10/);
});

test("pedido criado e não pago: reenvia o Pix; comprovante enviado ou Pix vencido não recebe cobrança", () => {
  const order = { id: "o1", code: "C123", amount: 50.5, createdAt: minutesAgo(45), pix: "00020126PIX", pixExpiresAt: null, checkoutUrl: null };
  assert.equal(decide(base({ order: { ...order, createdAt: minutesAgo(9) }, messages: chat("sim", 9) })), null);
  assert.equal(decide(base({ order: { ...order, createdAt: minutesAgo(11) }, messages: chat("sim", 11) }))!.kind, "pagamento");
  const night = at("2026-10-16T21:30:00");
  assert.equal(decide(base({ order: { ...order, createdAt: minutesAgo(11, night) }, messages: chat("sim", 11, night) }), night)!.kind, "pagamento");
  const reminder = decide(base({ order, messages: chat("sim", 46) }))!;
  assert.equal(reminder.kind, "pagamento");
  assert.match(reminder.texts[0], /#C123.*R\$\s50,50/s);
  assert.match(reminder.texts[0], /comprovante/);
  assert.equal(reminder.texts[1], "00020126PIX");
  assert.equal(decide(base({ order, messages: chat("já paguei", 40) })), null);
  assert.equal(decide(base({ order: { ...order, pixExpiresAt: minutesAgo(1) }, messages: chat("sim", 46) })), null);
  assert.match(decide(base({ order: { ...order, pix: null, checkoutUrl: "https://x/checkout" }, messages: chat("sim", 46) }))!.texts[0], /https:\/\/x\/checkout/);
});

test("retomar o bot libera o lembrete, contando a partir da retomada", () => {
  const messages: ReminderCandidate["messages"] = [...chat("100% pix", 60), { kind: "out", content: "[Vizinha] É pra 12h mesmo?", createdAt: minutesAgo(50) }];
  assert.equal(decide(base({ messages, resumedAt: minutesAgo(12) })), null);
  assert.equal(decide(base({ messages, resumedAt: minutesAgo(35) }))!.step, 1);
  // Escreveu de novo depois de retomar: a conversa é dela.
  assert.equal(decide(base({ messages, resumedAt: minutesAgo(55) })), null);
});

test("retirada em menos de 2 horas lembra em 10 minutos", () => {
  const para = (hora: string) => draft({ stage: "AWAITING_CONFIRMATION", fulfillmentType: "PICKUP", scheduledAt: at(`2026-10-16T${hora}:00`).toISOString(), paymentMethod: "PIX", paymentPercentage: 100 });
  assert.equal(decide(base({ draft: para("15:00"), messages: chat("100% pix", 8) })), null);
  assert.match(decide(base({ draft: para("15:00"), messages: chat("100% pix", 12) }))!.texts[0], /responder \*sim\*/);
  assert.equal(decide(base({ draft: para("16:30"), messages: chat("100% pix", 12) })), null);
});
