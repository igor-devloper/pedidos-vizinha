import assert from "node:assert/strict";
import test from "node:test";

import { describeCento, setLine, type AgentProduct } from "../services/whatsapp-bot/src/agent/cart.js";
import { flavorsInMessage, toUnits, unitsFromCento } from "../services/whatsapp-bot/src/agent/cento.js";
import { executeTool, type ToolDeps } from "../services/whatsapp-bot/src/agent/tools.js";

// Cadastro de hoje: vendido a cada 50, até 2 sabores por 50.
const cento = {
  id: "c", nome: "Cento ou meio cento de salgados", descricao: "", preco: "50", descontoPercentual: "0", categoria: "CENTO", emPromocao: false,
  totalUnidades: 50, maxTiposSalgado: 2, permitePagamentoParcial: true, saboresSugeridos: ["Risole misto", "Coxinha", "Bolinha de queijo", "Pastel frito", "Pastel frito doce"],
  comboItens: [], antecedenciaMinimaHoras: null, precisaSelecaoDeTipos: true, minQuantity: 50, allowsMultiple: true, saboresIndisponiveis: [],
} as AgentProduct;
const PEDIDO = "Olá bom dia, gostaria de pediria um centro de salgados pra hoje.\nSabores:\n• coxinha \n• bolinha de queijo \n• pastel frito\n• pastel frito doce";

function deps(fala: string) {
  let draft = { id: "d", phone: "5583999990000", items: [], stage: "COLLECTING", status: "ACTIVE", orderId: null } as never as ReturnType<ToolDeps["getDraft"]>;
  return { products: [cento], getDraft: () => draft, patchDraft: async (patch: object) => (draft = { ...draft, ...patch }), lastCustomerText: () => fala, now: () => new Date() } as never as ToolDeps;
}

test("um cento é 100 mesmo com lote de 50 no cadastro", () => {
  for (const [amount, kind, produto, units] of [
    [1, "centos", "cento", 100], [2, "centos", "cento", 200], [1, "meios_centos", "cento", 50], [1, "lotes", "cento", 100], [1, "lotes", "meio cento", 50],
    [1, "lotes", "Cento ou meio cento de salgados", 50], [100, "centos", "cento", 100], [100, "lotes", "cento", 100], [50, "lotes", "meio cento", 50], [80, "unidades", "cento", 80],
  ] as const) assert.equal(toUnits(amount, kind, produto, 50), units, `${amount} ${kind} ${produto}`);
  assert.equal(toUnits(2, "porcoes", "porção", 30), 60);
  assert.match(describeCento(cento), /um cento = 100 unidades, até 4 sabores; meio cento = 50 unidades, até 2 sabores/);
});

test("entende o cento do jeito que o cliente escreve", () => {
  for (const [fala, units] of [
    [PEDIDO, 100], ["1 cento de coxinha", 100], ["vou querer dois centos", 200], ["consigo meio cento para amanhã", 50], ["um cento e meio", 150], ["meio centro", 50],
    ["moro no centro", null], ["cento e vinte coxinhas", null], ["um cento, 50 coxinha e 50 risole", null], ["mais um cento", null], ["um cento ou meio cento", null], ["80 salgados", null],
  ] as const) assert.equal(unitsFromCento(fala), units, fala);
});

test("não deixa de fora sabor que o cliente listou", () => {
  assert.deepEqual(flavorsInMessage(PEDIDO, cento.saboresSugeridos), ["Coxinha", "Bolinha de queijo", "Pastel frito", "Pastel frito doce"]);
  assert.deepEqual(flavorsInMessage("coxinha, mas sem pastel frito", cento.saboresSugeridos), []);
  assert.deepEqual(flavorsInMessage("tem risole?", cento.saboresSugeridos), []);
});

test("conversa real: um centro com 4 sabores vira 100, 25 de cada", async () => {
  const d = deps(PEDIDO);
  // O que o modelo mandou naquele dia: 1 lote e só 2 sabores.
  const primeira = await executeTool("adicionar_item", { produto: "cento", quantidade: 1, quantidade_em: "lotes", sabores: [{ sabor: "coxinha", quantidade: 25 }, { sabor: "bolinha de queijo", quantidade: 25 }] }, d);
  assert.equal(primeira.ok, false);
  assert.match(String(primeira.erro), /também pediu: Pastel frito e Pastel frito doce/);
  const segunda = await executeTool("adicionar_item", { produto: "cento", quantidade: 1, quantidade_em: "lotes", sabores: ["coxinha", "bolinha de queijo", "pastel frito", "pastel doce"].map((sabor) => ({ sabor, quantidade: 25 })) }, d);
  assert.equal(segunda.ok, true, String(segunda.erro));
  assert.equal((segunda.item as { unidades: number }).unidades, 100);
  assert.equal(segunda.totalDosProdutos?.toString().replace(/\s/g, " "), "R$ 100,00");
});

test("sem divisão, sugere partes iguais", () => {
  const result = setLine([cento], [], { produto: "cento", quantidade: 1, quantidade_em: "centos", sabores: ["coxinha", "bolinha de queijo", "pastel frito", "pastel doce"].map((sabor) => ({ sabor })) });
  assert.equal(result.ok, false);
  assert.match(JSON.stringify(result), /25 de cada/);
});
