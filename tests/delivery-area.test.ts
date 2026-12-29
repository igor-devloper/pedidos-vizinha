import assert from "node:assert/strict";
import test from "node:test";

import { BAIRROS_PADRAO, descreverAreaDeEntrega, faixasDeEntrega, getDeliveryFee, mensagemForaDaArea, normalizarBairros, validarBairros } from "../lib/delivery";
import { mentionedDeliveryArea } from "../services/whatsapp-bot/src/agent/facts.js";
import { checkDeliveryArea, deliveryFeesFrom, LOCAL_DELIVERY_FEES } from "../services/whatsapp-bot/src/agent/delivery-area.js";

const faixas = faixasDeEntrega(BAIRROS_PADRAO).map(({ label, fee, neighborhoods }) => ({ area: label, fee, neighborhoods }));

test("a área de entrega é só do Centro de Cabedelo até Camboinha", () => {
  assert.deepEqual(faixas.map((area) => area.fee), [5, 8]);
  assert.match(mensagemForaDaArea(BAIRROS_PADRAO), /Entregamos apenas do Centro de Cabedelo até Camboinha/);
});

test("bairros da área têm taxa; os demais não são atendidos", () => {
  assert.equal(getDeliveryFee("Camboinha II").fee, 8);
  assert.equal(getDeliveryFee("Jardim Manguinhos").fee, 5);
  assert.equal(getDeliveryFee("Camalaú").covered, true);
  assert.equal(getDeliveryFee("Camalaú").fee, 5);
  assert.equal(getDeliveryFee("Ponta de Matos").covered, true);
  for (const outside of ["Poço", "Praia do Poço", "Intermares", "Jacaré", "Ponta de Campina", "Portal do Poço", "Bessa", "Manaíra", ""]) {
    const quote = getDeliveryFee(outside);
    assert.equal(quote.covered, false, outside);
    assert.equal(quote.agreed, false, outside);
  }
});

test("'Centro' só vale em Cabedelo; cidade diferente barra qualquer bairro", () => {
  assert.equal(getDeliveryFee("Centro").needsCity, true);
  assert.equal(getDeliveryFee("Centro").covered, false);
  assert.equal(getDeliveryFee("Centro", "Cabedelo").covered, true);
  assert.equal(getDeliveryFee("Centro, Cabedelo").covered, true);
  assert.equal(getDeliveryFee("Centro", "João Pessoa").covered, false);
  assert.equal(getDeliveryFee("Camboinha", "João Pessoa").covered, false);
  assert.equal(getDeliveryFee("Camboinha", "Cabedelo").covered, true);
});

test("o nome do bairro é casado por palavra inteira, não por pedaço", () => {
  assert.equal(getDeliveryFee("Centro Histórico, João Pessoa").covered, false);
  assert.equal(getDeliveryFee("Bairro dos Estados").covered, false);
});

test("a cópia da regra no bot dá o mesmo resultado que a do site", () => {
  const fees = faixas;
  const cases: Array<[string, string | undefined]> = [
    ["Camboinha II", undefined], ["Camboinha", "João Pessoa"], ["Centro", undefined], ["Centro", "Cabedelo"],
    ["Centro, Cabedelo", undefined], ["Poço", undefined], ["Intermares", "Cabedelo"], ["Vila São João", undefined], ["", undefined],
  ];
  for (const [neighborhood, city] of cases) {
    const site = getDeliveryFee(neighborhood, city);
    const bot = checkDeliveryArea(fees, neighborhood, city);
    assert.deepEqual({ covered: bot.covered, fee: bot.fee, needsCity: bot.needsCity }, { covered: site.covered, fee: site.fee, needsCity: site.needsCity }, `${neighborhood} / ${city}`);
  }
});

test("a lista do bot é igual à do site (para o bot não depender do deploy do site)", () => {
  assert.deepEqual(LOCAL_DELIVERY_FEES, faixas);
});

test("site antigo (sem deliveryArea) manda a lista velha: o bot usa a dele e continua barrando Poço e Intermares", () => {
  const oldSite = {
    deliveryFees: [{ area: "Poço", fee: 10, neighborhoods: ["Poço", "Intermares", "Jacaré", "Centro"] }],
  };
  const fees = deliveryFeesFrom(oldSite);
  assert.equal(checkDeliveryArea(fees, "Intermares").covered, false);
  assert.equal(checkDeliveryArea(fees, "Poço").covered, false);
  assert.equal(checkDeliveryArea(fees, "Camboinha II").covered, true);
  const newSite = { deliveryArea: "Entregamos apenas…", deliveryFees: LOCAL_DELIVERY_FEES };
  assert.equal(deliveryFeesFrom(newSite), LOCAL_DELIVERY_FEES);
});

test("caso real: Santa Catarina e os outros bairros até Camboinha são atendidos", () => {
  for (const nome of ["Santa catarina", "Santa Catarina, Cabedelo", "Monte Castelo", "Formosa", "Praia Formosa", "Jardim Brasília", "Jd. Brasilia", "Areia Dourada", "J. Manguinhos", "Manguinhos", "Vila Sao Joao"]) {
    assert.equal(getDeliveryFee(nome).fee, 5, nome);
    assert.equal(checkDeliveryArea(LOCAL_DELIVERY_FEES, nome).covered, true, nome);
  }
  assert.equal(getDeliveryFee("Jardim Camboinha").fee, 8);
});

test("nome de rua não é bairro na mensagem do cliente", () => {
  assert.equal(mentionedDeliveryArea("Rua das Acácias, 10 apartamento 2\nSanta catarina", LOCAL_DELIVERY_FEES)?.name, "Santa Catarina");
  assert.equal(mentionedDeliveryArea("travessa santa catarina 18, camboinha", LOCAL_DELIVERY_FEES)?.name, "Camboinha");
  assert.equal(mentionedDeliveryArea("rua formosa, 10, intermares", LOCAL_DELIVERY_FEES), null);
});

test("lista do painel: preço próprio, o nome mais comprido vence e o bot recebe igual", () => {
  const bairros = [{ nome: "Camboinha", taxa: 8 }, { nome: "Jardim Camboinha", taxa: 10 }, { nome: "Poço", taxa: 12.5 }, { nome: "Centro", taxa: 0 }];
  const fees = faixasDeEntrega(bairros).map(({ label, fee, neighborhoods }) => ({ area: label, fee, neighborhoods }));
  for (const [nome, cidade, taxa] of [["Camboinha II", undefined, 8], ["Jardim Camboinha", undefined, 10], ["Praia do Poço", "Cabedelo", 12.5], ["Centro", "Cabedelo", 0]] as const) {
    assert.deepEqual([getDeliveryFee(nome, cidade, bairros).covered, getDeliveryFee(nome, cidade, bairros).fee], [true, taxa], nome);
    assert.deepEqual([checkDeliveryArea(fees, nome, cidade).covered, checkDeliveryArea(fees, nome, cidade).fee], [true, taxa], nome);
  }
  assert.equal(getDeliveryFee("Santa Catarina", undefined, bairros).covered, false);
  assert.match(descreverAreaDeEntrega(bairros), /nestes bairros de Cabedelo: Camboinha, Jardim Camboinha, Poço e Centro/);
});

test("a lista do painel é conferida antes de salvar; sem lista vale a padrão", () => {
  assert.deepEqual(validarBairros([{ nome: "  Santa   Catarina ", taxa: 5.005 }]), { bairros: [{ nome: "Santa Catarina", taxa: 5 }] });
  for (const ruim of [[], "x", [{ nome: "", taxa: 5 }], [{ nome: "Centro", taxa: -1 }], [{ nome: "Centro", taxa: "5" }], [{ nome: "Camalaú", taxa: 5 }, { nome: "camalau", taxa: 6 }]]) assert.ok("erro" in validarBairros(ruim));
  assert.deepEqual(normalizarBairros(null), BAIRROS_PADRAO);
  assert.match(descreverAreaDeEntrega(BAIRROS_PADRAO), /do Centro de Cabedelo até Camboinha/);
});
