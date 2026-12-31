import assert from "node:assert/strict";
import test from "node:test";

import { createBatcher } from "../services/whatsapp-bot/src/agent/batcher.js";
import { applyStock, type AgentProduct } from "../services/whatsapp-bot/src/agent/cart.js";
import { buildFacts } from "../services/whatsapp-bot/src/agent/facts.js";
import { catalogMoney, extractMoney, findUnverifiedMoney } from "../services/whatsapp-bot/src/agent/guard.js";
import { priceNotice, spokenMoney, unitsAsked } from "../services/whatsapp-bot/src/agent/preco.js";
import { flavorsNotice } from "../services/whatsapp-bot/src/agent/stock-notice.js";
import { buildMenuMessage } from "../services/whatsapp-bot/src/agent/tools.js";
import { readyReminderText, type ReadyOrder } from "../services/whatsapp-bot/src/pedido-pronto.js";

// Como o cardápio está hoje: um produto só, 30 reais a cada 30 unidades.
const salgados = {
  id: "s", nome: "Salgados da vizinha", descricao: "", preco: "30", descontoPercentual: "0", categoria: "CENTO", emPromocao: false,
  totalUnidades: 30, maxTiposSalgado: 1, permitePagamentoParcial: true, saboresSugeridos: ["Coxinha", "Risole misto", "Churros", "Pão delícia"],
  comboItens: [], antecedenciaMinimaHoras: null, precisaSelecaoDeTipos: true, minQuantity: 30, allowsMultiple: true,
} as AgentProduct;
const business = { name: "Vizinha Salgateria", cardapioUrl: "https://x/cardapio", pickupAddress: "Rua A, 10" };
const stock = { esgotados: ["Pão delícia"], livres: { coxinha: 576, "risole misto": 490, churros: 0, "pao delicia": 0 } };

test("cardápio: cento primeiro, só o que tem e com a quantidade", () => {
  const menu = buildMenuMessage(applyStock([salgados], stock), business);
  assert.match(menu, /\*R\$ 100\* o cento/);
  assert.match(menu, /a partir de \*30 unidades\* \(R\$ 30\)/);
  assert.match(menu, /• Coxinha \(576 disponíveis\)\n• Risole misto \(490 disponíveis\)/);
  assert.doesNotMatch(menu, /Churros|Pão delícia|acabou|não temos|1 sabores/i);
  const semEstoque = buildMenuMessage([salgados], business);
  assert.match(semEstoque, /• Churros/);
  assert.doesNotMatch(semEstoque, /disponíveis/);
});

test("cardápio sem nada para vender não anuncia produto vazio", () => {
  const menu = buildMenuMessage(applyStock([salgados], { esgotados: salgados.saboresSugeridos, livres: {} }), business);
  assert.doesNotMatch(menu, /Salgados da vizinha|R\$/);
});

test("os fatos trazem o preço falado e guardam o que acabou só para quando pedirem", () => {
  const facts = buildFacts({ products: applyStock([salgados], stock), deliveryFees: [], pickupAddress: "Rua A, 10" });
  assert.match(facts, /o cento 100 reais; meio cento 50 reais; 30 unidades \(o mínimo\) 30 reais/);
  assert.match(facts, /Coxinha 576, Risole misto 490/);
  assert.match(facts, /ACABOU HOJE \(não anote; só fale disso se o cliente pedir este sabor\): Pão delícia/);
});

test("pergunta de preço leva o valor certo na medida do cliente", () => {
  assert.match(priceNotice("Qual o valor de cento?", [salgados])!, /o cento = 100 reais/);
  assert.match(priceNotice("qual o valor dos salgados", [salgados])!, /A partir de 30 unidades/);
  assert.match(priceNotice("Quanto fica 250 salgados?", [salgados])!, /250 unidades = 250 reais/);
  assert.match(priceNotice("quanto custa 20 coxinhas", [salgados])!, /o mínimo é 30/);
  assert.equal(priceNotice("quero 100 coxinhas para amanhã", [salgados]), null);
  assert.equal(unitsAsked("quanto fica para retirar às 17h?"), null);
  assert.equal(unitsAsked("quanto custa para o dia 31/12"), null);
});

test("perguntou os sabores: a lista vai com as quantidades, sem o que acabou", () => {
  const products = applyStock([salgados], stock);
  for (const text of ["Quais sabores tem hoje?", "o que vocês têm disponível?", "tem churros?", "tô em dúvida"]) {
    assert.match(flavorsNotice(text, products)!, /Coxinha \(576 disponíveis\)\n• Risole misto \(490 disponíveis\)$/, text);
  }
  assert.equal(flavorsNotice("100 coxinhas para amanhã", products), null);
  assert.equal(flavorsNotice("Quais sabores tem hoje?", [salgados]), null);
});

test("valor inventado em 'reais' também é barrado", () => {
  assert.deepEqual(extractMoney("O cento é 100 reais, e 250 por R$ 1.250,50"), [100, 1250.5]);
  assert.deepEqual(extractMoney("fica 1.200 reais ou 82,50 reais"), [1200, 82.5]);
  const allowed = catalogMoney([salgados]);
  assert.deepEqual(findUnverifiedMoney("O cento é 100 reais!", allowed), []);
  assert.deepEqual(findUnverifiedMoney("O cento é 90 reais!", allowed), [90]);
  for (const value of spokenMoney("quanto fica 250 salgados?", [salgados])) allowed.add(value);
  assert.deepEqual(findUnverifiedMoney("250 ficam por 250 reais", allowed), []);
});

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

test("mensagem que chega antes da resposta: responde uma vez só, com tudo", async () => {
  const answered: string[][] = [];
  const batcher = createBatcher<string>({
    quietMs: 20, maxWaitMs: 100,
    onFlush: async (_key, items, turn) => {
      await sleep(40);
      if (turn.hasNewer()) return "refazer";
      answered.push(items);
    },
  });
  batcher.push("a", "quero 100 coxinhas");
  await sleep(35);
  batcher.push("a", "para amanhã");
  await sleep(200);
  assert.deepEqual(answered, [["quero 100 coxinhas", "para amanhã"]]);
});

test("cliente que não para de escrever recebe resposta mesmo assim", async () => {
  let turns = 0;
  const answered: string[][] = [];
  const batcher = createBatcher<string>({
    quietMs: 5, maxWaitMs: 20,
    onFlush: async (_key, items, turn) => {
      turns += 1;
      if (turns < 6) batcher.push("a", String(turns));
      if (turn.hasNewer()) return "refazer";
      answered.push(items);
    },
  });
  batcher.push("a", "0");
  await sleep(300);
  assert.deepEqual(answered[0], ["0", "1", "2"]);
  assert.deepEqual(answered.flat(), ["0", "1", "2", "3", "4", "5"]);
});

const NOW = new Date("2026-12-31T14:00:00-03:00");
const ready = (patch: Partial<ReadyOrder> = {}): ReadyOrder => ({
  id: "o", code: "C123", customerName: "Maria José", customerPhone: "5583999990000", fulfillmentType: "PICKUP",
  scheduledAt: new Date("2026-12-31T15:00:00Z"), notifiedAt: new Date(NOW.getTime() - 16 * 60_000), balance: null, ...patch,
});

test("pedido pronto: lembra 15 minutos depois, com endereço, horário e o restante", () => {
  const text = readyReminderText(ready(), "Rua A, 10", NOW)!;
  assert.match(text, /Oi, Maria!.*#C123.*Rua A, 10.*15:00/s);
  assert.doesNotMatch(text, /restante/);
  assert.match(readyReminderText(ready({ balance: { amount: 50, url: "https://x/saldo" } }), "Rua A, 10", NOW)!, /R\$\s50,00.*https:\/\/x\/saldo/s);
});

test("pedido pronto: quando não lembra", () => {
  const ago = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000);
  assert.equal(readyReminderText(ready({ notifiedAt: ago(14) }), "", NOW), null);
  assert.equal(readyReminderText(ready({ notifiedAt: ago(61) }), "", NOW), null);
  assert.equal(readyReminderText(ready({ scheduledAt: new Date("2027-01-10T15:00:00Z") }), "", NOW), null);
  assert.equal(readyReminderText(ready({ fulfillmentType: "DELIVERY" }), "", NOW), null);
  assert.match(readyReminderText(ready({ fulfillmentType: "DELIVERY", balance: { amount: 50, url: "u" } }), "", NOW)!, /entrega/);
});
