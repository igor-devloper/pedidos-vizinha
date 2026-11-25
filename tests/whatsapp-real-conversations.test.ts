// Casos tirados de conversas reais em que o bot errou.
import assert from "node:assert/strict";
import test from "node:test";

import { historyToContents } from "../services/whatsapp-bot/src/agent/agent-loop.js";
import { setLine, type AgentProduct } from "../services/whatsapp-bot/src/agent/cart.js";
import { LOCAL_DELIVERY_FEES } from "../services/whatsapp-bot/src/agent/delivery-area.js";
import { buildFacts, deniesDelivery, findUnknownStreets, mentionedDeliveryArea, sanitizeReply } from "../services/whatsapp-bot/src/agent/facts.js";
import { needsMenuAfterReply } from "../services/whatsapp-bot/src/agent/guard.js";
import { matchName } from "../services/whatsapp-bot/src/agent/name-matching.js";
import { conversationKeys, PAUSE_SQL } from "../services/whatsapp-bot/src/conversation-sql.js";
import { describeOwnerMessage } from "../services/whatsapp-bot/src/owner-message.js";

const PICKUP = "Rua Enivaldo Figueiredo de Miranda, 379";
// Sabores como estão no cardápio publicado (inclusive o "Paste" sem L).
const SALGADINHOS = ["Coxinha de frango", "Bolinha de queijo", "Enroladinho de salsicha", "Pastel frito", "Pastel Frito doce", "Risole Misto"];
const TRADICIONAL = ["Coxinha de frango", "Bolinha de queijo", "Enroladinho de salsicha", "Pastel frito", "Paste frito doce", "Risole Misto"];

const salgadinhos: AgentProduct = {
  id: "s", nome: "Salgadinhos", descricao: "", preco: "30", descontoPercentual: "0", categoria: "CENTO",
  emPromocao: false, totalUnidades: 30, maxTiposSalgado: 2, permitePagamentoParcial: true,
  saboresSugeridos: SALGADINHOS, comboItens: [], antecedenciaMinimaHoras: null, precisaSelecaoDeTipos: true,
  minQuantity: 30, allowsMultiple: true,
};

test("80 salgados é um pedido válido, com até 4 sabores", () => {
  const result = setLine([salgadinhos], [], {
    produto: "salgadinhos", quantidade: 80,
    sabores: [{ sabor: "coxinha", quantidade: 30 }, { sabor: "queijo", quantidade: 30 }, { sabor: "pastel doce", quantidade: 20 }],
  });
  assert.equal(result.ok, true);
});

test("sabores ditos do jeito do cliente", () => {
  const found = (input: string, options: string[]) => matchName(input, options);
  assert.deepEqual(found("pastel frito", SALGADINHOS), { status: "match", option: "Pastel frito" });
  assert.deepEqual(found("pastel de carne açucarado", SALGADINHOS), { status: "match", option: "Pastel Frito doce" });
  assert.deepEqual(found("pastel doce", TRADICIONAL), { status: "match", option: "Paste frito doce" });
  assert.deepEqual(found("pastel frito de carne", SALGADINHOS), { status: "match", option: "Pastel frito" });
  assert.equal(found("pastel de carne", SALGADINHOS).status, "ambiguous");
  assert.equal(found("pastel de camarão", SALGADINHOS).status, "ambiguous", "pergunta qual pastel, não adivinha");
  assert.equal(found("brigadeiro", SALGADINHOS).status, "none");
});

test("endereço inventado é detectado; o da loja e o do cliente passam", () => {
  const known = [PICKUP, "Rua São João 123, cabedelo"];
  assert.deepEqual(findUnknownStreets("Ficamos na *Rua Tenente Antônio João, 105*, Centro.", known), ["Rua Tenente Antônio João"]);
  assert.deepEqual(findUnknownStreets(`Retirada na ${PICKUP}.`, known), []);
  assert.deepEqual(findUnknownStreets("Entrega na Rua São João, 123. Confirma?", known), []);
  assert.deepEqual(findUnknownStreets("Me diga a rua e o número. Na Rua e Número certinhos?", [PICKUP, "rua e numero"]), []);
});

test("Camalaú é atendido e a negativa é detectada", () => {
  assert.equal(mentionedDeliveryArea("Camalaú", LOCAL_DELIVERY_FEES)?.fee, 5);
  assert.equal(mentionedDeliveryArea("moro no Poço", LOCAL_DELIVERY_FEES), null);
  assert.equal(deniesDelivery("Ah, que pena! Para Camalaú, nós não fazemos entregas."), true);
  assert.equal(deniesDelivery("Entregamos em Camalaú sim!"), false);
  const facts = buildFacts({ products: [salgadinhos], deliveryFees: LOCAL_DELIVERY_FEES, pickupAddress: PICKUP });
  assert.match(facts, /Camalaú/);
  assert.match(facts, /QUALQUER quantidade/);
  assert.ok(facts.includes(PICKUP));
});

test("falas da Vizinha viram contexto e as marcações nunca saem na resposta", () => {
  const contents = historyToContents([
    { kind: "in", content: "Vai ser entrega" },
    { kind: "out", content: "[Vizinha] [mensagem sem texto]" },
    { kind: "out", content: "[Vizinha] R$ 85,00" },
  ]);
  assert.equal(contents.some((content) => content.role === "model"), false);
  assert.match(JSON.stringify(contents), /A Vizinha \(dona\)/);
  assert.doesNotMatch(JSON.stringify(contents), /mensagem sem texto/);
  assert.equal(sanitizeReply("Qual dos dois?[Vizinha] [mensagem sem texto]"), "Qual dos dois?");
});

test("só resposta de verdade da Vizinha pausa o bot", () => {
  assert.equal(describeOwnerMessage({ conversation: "Bom dia amiga" }, "Bom dia amiga"), "Bom dia amiga");
  assert.equal(describeOwnerMessage({ audioMessage: {} }, ""), "(enviou um áudio)");
  assert.equal(describeOwnerMessage({ reactionMessage: {} }, ""), null);
  assert.equal(describeOwnerMessage({ protocolMessage: {} }, ""), null);
  assert.equal(describeOwnerMessage(null, ""), null);
});

test("a pausa vale para o telefone e para o @lid, com SQL aceito pelo Postgres", () => {
  assert.deepEqual(conversationKeys(["123@lid", "5583@s.whatsapp.net", undefined]), ["123@lid", "5583@s.whatsapp.net"]);
  // make_interval(hours => decimal) não existe no Postgres: a pausa falhava sempre.
  assert.doesNotMatch(PAUSE_SQL, /hours\s*=>/);
});

test("cliente que já chega pedindo não recebe o cardápio por cima", () => {
  assert.equal(needsMenuAfterReply(true, ["adicionar_item"]), false);
  assert.equal(needsMenuAfterReply(true, []), true);
});
