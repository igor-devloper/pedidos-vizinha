import assert from "node:assert/strict";
import test from "node:test";

import type { AgentProduct } from "../services/whatsapp-bot/src/agent/cart.js";
import { flavorAliases, inventedFlavors, knownFlavorTexts } from "../services/whatsapp-bot/src/agent/flavor-check.js";
import { matchName, resolveFlavors } from "../services/whatsapp-bot/src/agent/name-matching.js";
import { executeTool, type ToolDeps } from "../services/whatsapp-bot/src/agent/tools.js";

const sabores = ["Risole misto", "Coxinha", "Bolinha de queijo", "Enroladinho de salsicha", "Pastel frito", "Pastel frito doce", "Empada de frango", "Empada doce", "Pastel de forno", "Pastel de forno de queijo"];
const apelidos = flavorAliases(sabores, [["Pastel frito", "Pastel frito de carne", "Pastel de carne"], ["Pastel frito doce", "Pastel de carne açucarado"], ["Risole misto", "Risole"], ["Pastel de forno", "Pastel de forno de frango"]]);
const cento = {
  id: "c", nome: "Cento ou meio cento de salgados", descricao: "", preco: "50", descontoPercentual: "0", categoria: "CENTO", emPromocao: false, totalUnidades: 50, maxTiposSalgado: 2,
  permitePagamentoParcial: true, saboresSugeridos: sabores, saboresApelidos: apelidos, comboItens: [], antecedenciaMinimaHoras: null, precisaSelecaoDeTipos: true, minQuantity: 50, allowsMultiple: true, saboresIndisponiveis: [],
} as AgentProduct;

const PEDIDO = "Eu vou querer 70 coxinhas, 40 pasteis de carne, 50 empadinhas de frango, 40 empadas doce";
const u = (text: string) => ({ role: "user" as const, text });
const m = (text: string) => ({ role: "model" as const, text });
const SUGESTAO = m("Quais sabores você prefere? Posso sugerir 50 de cada (ex: coxinha, bolinha de queijo, risole e empada doce)?");

function harness(conversa: Parameters<typeof knownFlavorTexts>[0]) {
  let draft = { id: "d", items: [], stage: "COLLECTING", status: "ACTIVE", orderId: null } as never as ReturnType<ToolDeps["getDraft"]>;
  const deps = {
    products: [cento], getDraft: () => draft, patchDraft: async (patch: object) => (draft = { ...draft, ...patch }), now: () => new Date(),
    lastCustomerText: () => conversa.at(-1)!.text, knownFlavorTexts: () => knownFlavorTexts(conversa),
  } as never as ToolDeps;
  const run = (itens: Array<[string, number]>) => executeTool("adicionar_item", { produto: "cento", quantidade: 200, quantidade_em: "unidades", sabores: itens.map(([sabor, quantidade]) => ({ sabor, quantidade })) }, deps);
  return { run, get itens() { return (draft.items as unknown as Array<{ selectedItems: unknown }>)[0]?.selectedItems; } };
}
const inventados = (conversa: Parameters<typeof knownFlavorTexts>[0], chosen: string[]) => {
  const texts = knownFlavorTexts(conversa);
  return texts ? inventedFlavors(chosen, texts, sabores, apelidos) : [];
};

test("pedido real: empadinha é empada e pastel de carne é o pastel frito", async () => {
  const h = harness([u(PEDIDO)]);
  const result = await h.run([["coxinhas", 70], ["pasteis de carne", 40], ["empadinhas de frango", 50], ["empadas doce", 40]]);
  assert.equal(result.ok, true, String(result.erro));
  assert.deepEqual(h.itens, [["Coxinha", 70], ["Pastel frito", 40], ["Empada de frango", 50], ["Empada doce", 40]].map(([tipo, quantidade]) => ({ tipo, quantidade })));
});

test("pedido real: 'Entrega' e '18 horas' não autorizam trocar por risole", async () => {
  const h = harness([u("200 salgados para o dia 31"), SUGESTAO, u(PEDIDO), m("Quer trocar a empadinha por qual opção (Coxinha, Bolinha de queijo, Risole misto ou Empada doce)?"), u("Entrega\n18 horas")]);
  const result = await h.run([["Coxinha", 70], ["Pastel frito", 40], ["Risole misto", 50], ["Empada doce", 40]]);
  // O inventado fica fora, o resto fica anotado e o bot sabe que faltam 50.
  assert.match(String(result.avisos), /NÃO pediu: Risole misto/);
  assert.match(String(result.avisos), /Faltam 50 unidades/);
  assert.deepEqual(h.itens, [{ tipo: "Coxinha", quantidade: 70 }, { tipo: "Pastel frito", quantidade: 40 }, { tipo: "Empada doce", quantidade: 40 }]);
  assert.ok((result.faltaPreencher as string[]).includes("sabores e quantidades dos itens"));
  // Só com sabor inventado, nada entra e o que já estava anotado não muda.
  assert.equal((await h.run([["Risole misto", 200]])).ok, false);
  assert.equal((h.itens as unknown[]).length, 3);
});

test("sabor que não existe não apaga os que foram entendidos", async () => {
  const h = harness([u("70 coxinhas, 80 pasteis de carne e 50 empadinhas de camarão")]);
  const result = await h.run([["coxinhas", 70], ["pasteis de carne", 80], ["empadinhas de camarão", 50]]);
  assert.match(String(result.avisos), /camarão/);
  assert.deepEqual(h.itens, [{ tipo: "Coxinha", quantidade: 70 }, { tipo: "Pastel frito", quantidade: 80 }]);
});

test("aceitar a sugestão ou deixar a escolha com a loja continua valendo", () => {
  const sugeridos = ["Coxinha", "Bolinha de queijo", "Risole misto", "Empada doce"];
  for (const fala of ["pode ser", "Sim, entrega às 18h", "50 de cada", "quero essa sugestão", "Entrega\nperfeito", "pode ser sortido", "tanto faz", "você escolhe"])
    assert.deepEqual(inventados([SUGESTAO, u(fala)], sugeridos), [], fala);
  for (const fala of ["Entrega", "18 horas", "não quero esses", "quanto fica?"]) assert.deepEqual(inventados([SUGESTAO, u(fala)], sugeridos), sugeridos, fala);
});

test("reconhece o sabor com apelido, erro de digitação e plural; palavra de recheio não vira outro salgado", () => {
  for (const [fala, chosen] of [
    ["50 rizoles e 50 coxnhas", ["Risole misto", "Coxinha"]], ["enrolado de salsicha", ["Enroladinho de salsicha"]], ["pastel doce", ["Pastel frito doce"]],
    ["25 bolinhas, 25 empadinhas de frango", ["Bolinha de queijo", "Empada de frango"]], ["50 pasteis\no normal", ["Pastel frito"]], ["pastel\nde carne", ["Pastel frito"]], ["empada\na de frango mesmo", ["Empada de frango"]], ["quero coxinha\ne pastelzinho assado", ["Coxinha", "Pastel de forno"]],
  ] as const) assert.deepEqual(inventados([u(fala)], [...chosen]), [], fala);
  assert.deepEqual(inventados([u("100 coxinhas de frango")], ["Coxinha", "Empada de frango"]), ["Empada de frango"]);
  // Só o tipo ("empada") ou um recheio que não existe: o bot tem de perguntar.
  assert.deepEqual(inventados([u("50 empadinhas de camarão")], ["Empada de frango"]), ["Empada de frango"]);
  assert.deepEqual(inventados([u("50 empadas")], ["Empada doce"]), ["Empada doce"]);
  assert.deepEqual(inventados([u("50 empadas"), m("Empada de frango ou empada doce?"), u("os dois")], ["Empada de frango", "Empada doce"]), []);
});

test("apelido só vale quando é o nome inteiro; 'empadinha' sozinha ainda pergunta qual", () => {
  assert.deepEqual(matchName("pastel de carne", sabores, apelidos), { status: "match", option: "Pastel frito" });
  assert.equal(matchName("pastel", sabores, apelidos).status, "ambiguous");
  assert.deepEqual(matchName("empadinhas", sabores, apelidos), { status: "ambiguous", options: ["Empada de frango", "Empada doce"] });
  assert.equal(resolveFlavors([{ sabor: "empadinha de camarão", quantidade: 10 }], sabores, apelidos).problems.length, 1);
});
