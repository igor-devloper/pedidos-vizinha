import assert from "node:assert/strict";
import test from "node:test";

import { setLine, type AgentProduct } from "../services/whatsapp-bot/src/agent/cart.js";
import { buildFacts, findInventedClaims } from "../services/whatsapp-bot/src/agent/facts.js";
import { validateCartItemQuantities } from "../services/whatsapp-bot/src/order-quantity.js";
import {
  buildFlavorGrid,
  comboMissingFlavors,
  filterAvailableFlavors,
  isFlavorUnavailable,
  normalizeUnavailableFlavors,
} from "../services/whatsapp-bot/src/flavor-availability.js";

const FLAVORS = ["Coxinha", "Pastel de carne", "Bolinha de queijo"];

function product(overrides: Partial<AgentProduct>): AgentProduct {
  return {
    id: "p",
    nome: "Cento",
    descricao: "",
    preco: "90",
    descontoPercentual: "0",
    categoria: "CENTO",
    emPromocao: false,
    totalUnidades: 100,
    maxTiposSalgado: 3,
    permitePagamentoParcial: true,
    saboresSugeridos: FLAVORS,
    comboItens: [],
    antecedenciaMinimaHoras: null,
    precisaSelecaoDeTipos: true,
    minQuantity: 100,
    allowsMultiple: true,
    ...overrides,
  };
}

test("comparação de sabores ignora acento, caixa e espaços repetidos", () => {
  assert.equal(isFlavorUnavailable("  pastel  DE carne ", ["Pastel de Carne"]), true);
  assert.equal(isFlavorUnavailable("Coxinha", ["Pastel de carne"]), false);
  assert.deepEqual(filterAvailableFlavors(FLAVORS, ["coxinha"]), ["Pastel de carne", "Bolinha de queijo"]);
  assert.deepEqual(normalizeUnavailableFlavors(["Coxinha", "coxinha ", "", 3]), ["Coxinha"]);
});

test("a grade junta os sabores de todos os produtos sem repetir", () => {
  const grid = buildFlavorGrid([
    { categoria: "CENTO", saboresSugeridos: ["Coxinha", "Churros"] },
    { categoria: "CENTO", saboresSugeridos: ["coxinha", "Quibe"] },
    { categoria: "COMBO", comboItens: [{ nome: "Risole", quantidade: 10 }] },
    { categoria: "LANCHONETE", saboresSugeridos: ["Suco"], precisaSelecaoDeTipos: false },
  ]);
  assert.deepEqual(grid, ["Coxinha", "Churros", "Quibe", "Risole"]);
});

test("combo com item esgotado fica indisponível", () => {
  const combo = { categoria: "COMBO", comboItens: [{ nome: "Coxinha", quantidade: 10 }, { nome: "Risole", quantidade: 10 }] };
  assert.deepEqual(comboMissingFlavors(combo, ["risole"]), ["Risole"]);
  assert.deepEqual(comboMissingFlavors(combo, []), []);
});

test("o bot recusa anotar sabor que acabou e lista só o que tem", () => {
  const cento = product({ saboresIndisponiveis: ["Coxinha"] });
  const result = setLine([cento], [], { produto: "Cento", quantidade: 100, sabores: [{ sabor: "coxinha", quantidade: 100 }] });
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.match(result.erro, /acabou hoje/i);
    assert.match(result.sugestoes?.join(" ") ?? "", /Pastel de carne/);
    assert.doesNotMatch(result.sugestoes?.join(" ") ?? "", /Coxinha/);
  }
});

test("o bot aceita os sabores que ainda tem", () => {
  const cento = product({ saboresIndisponiveis: ["Coxinha"] });
  const result = setLine([cento], [], { produto: "Cento", quantidade: 100, sabores: [{ sabor: "pastel de carne", quantidade: 100 }] });
  assert.equal(result.ok, true);
});

test("o bot recusa combo com item esgotado", () => {
  const combo = product({
    nome: "Combo festa",
    categoria: "COMBO",
    comboItens: [{ nome: "Coxinha", quantidade: 50 }],
    saboresSugeridos: ["Coxinha"],
    saboresIndisponiveis: ["Coxinha"],
    allowsMultiple: false,
    minQuantity: null,
  });
  const result = setLine([combo], [], { produto: "Combo festa", quantidade: 1 });
  assert.equal(result.ok, false);
  if (!result.ok) assert.match(result.erro, /indisponível hoje/i);
});

test("os fatos do bot separam o que tem do que acabou e dizem que não há promoção", () => {
  const facts = buildFacts({
    products: [product({ saboresIndisponiveis: ["Coxinha"] })],
    deliveryFees: [],
    pickupAddress: "Rua A, 10",
  });
  assert.match(facts, /sabores de hoje: Pastel de carne, Bolinha de queijo/);
  assert.match(facts, /ACABOU HOJE.*Coxinha/);
  assert.match(facts, /Nenhuma promoção/);
});

test("a validação do pedido recusa sabor esgotado", () => {
  assert.throws(
    () =>
      validateCartItemQuantities({
        product: { nome: "Cento", totalUnidades: 100, maxTiposSalgado: 3, precisaSelecaoDeTipos: true, saboresSugeridos: FLAVORS, productType: { allowsMultiple: true, minQuantity: 100 } },
        audience: "VIZINHA",
        quantity: 1,
        requestedUnits: 100,
        selectedItems: [{ tipo: "Coxinha", quantidade: 100 }],
        unavailableFlavors: ["coxinha"],
      }),
    /Coxinha acabou hoje/,
  );
});

test("trava contra oferta inventada (caso real: dia 31)", () => {
  const none = { hasPromotion: false, hasSpecialDates: false };
  assert.equal(findInventedClaims("No dia 31 temos uma oferta especial para você! 🎉", none).length, 1);
  assert.equal(findInventedClaims("Vamos ter horário especial na véspera.", none).length, 1);
  assert.equal(findInventedClaims("Ganhe um brinde na compra de 2 centos.", none).length, 1);
});

test("a trava deixa passar negação, promoção real e conversa normal", () => {
  const none = { hasPromotion: false, hasSpecialDates: false };
  assert.deepEqual(findInventedClaims("No momento não temos promoção. Quer o cardápio?", none), []);
  assert.deepEqual(findInventedClaims("Dia 31 é quarta, atendemos das 10h às 17h. Qual horário?", none), []);
  assert.deepEqual(findInventedClaims("O Cento está em promoção por R$ 85,00.", { hasPromotion: true, hasSpecialDates: false }), []);
  assert.deepEqual(findInventedClaims("Dia 24/12 funcionamos das 10h às 14h, horário especial de Natal.", { hasPromotion: false, hasSpecialDates: true }), []);
});
