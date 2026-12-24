import assert from "node:assert/strict";
import test from "node:test";

import { keepSpokenAddress, knownAddressText } from "../services/whatsapp-bot/src/agent/address-check.js";
import { executeTool, type ToolDeps } from "../services/whatsapp-bot/src/agent/tools.js";

const conversa = ["Eu gostaria de um cento", "Coxinha\nBolinha de queijo", "Está saindo pra hoje?", "Seria para entrega às 16h", "Vai ser no pix"];
const check = (falas: string[], args: Partial<Record<"rua" | "numero" | "bairro" | "referencia", string>>) =>
  keepSpokenAddress({ rua: "", numero: "", bairro: "", referencia: "", ...args }, falas);

function harness(falas: string[]) {
  let draft = { id: "d", items: [], stage: "COLLECTING", orderId: null } as never as ReturnType<ToolDeps["getDraft"]>;
  const deps = {
    products: [], getDraft: () => draft, patchDraft: async (patch: object) => (draft = { ...draft, ...patch }),
    api: { storeInfo: async () => { throw new Error("fora do ar"); } }, knownAddressTexts: () => falas,
  } as never as ToolDeps;
  return { get draft() { return draft; }, run: (args: object) => executeTool("definir_entrega", { tipo: "entrega", ...args }, deps) };
}

test("caso da Alessandra: só disse entrega, nada do endereço é anotado e o bot pergunta", async () => {
  const h = harness(conversa);
  const result = await h.run({ rua: "Centro", numero: "s/n", bairro: "Centro", cidade: "Cabedelo", referencia: "Sem referência" });
  assert.equal(result.ok, true);
  assert.equal(h.draft.fulfillmentType, "DELIVERY");
  assert.deepEqual([h.draft.deliveryStreet, h.draft.deliveryNumber, h.draft.deliveryNeighborhood, h.draft.deliveryReference], [undefined, undefined, undefined, undefined]);
  for (const falta of ["rua da entrega", "número da casa", "bairro"]) assert.ok((result.faltaPreencher as string[]).includes(falta));
  assert.match(String(result.naoAnotado), /NÃO informou/);
});

test("endereço dela, sem bairro: guarda rua, número e referência e pergunta só o bairro", () => {
  const { kept, invented } = check([...conversa, "Endereço \nRua Antônio Moreira Cardoso n 19\nRua do colégio alteza  (antigo hebreus?\nEntrega no mercadinho martins"],
    { rua: "Rua Antônio Moreira Cardoso", numero: "19", bairro: "Centro", referencia: "Mercadinho Martins, próximo ao Colégio Alteza (antigo Hebreus)" });
  assert.deepEqual(invented, ["bairro"]);
  assert.equal(kept.numero, "19");
  assert.match(kept.referencia, /Martins/);
});

test("endereços de verdade passam, com erro de digitação, sem número e por extenso", () => {
  for (const [fala, args] of [
    ["travessa santa catarina 18 camalau, depois da arte e decoração", { rua: "Travessa Santa Catarina", numero: "18", bairro: "Camalaú", referencia: "Depois da Arte e Decoração" }],
    ["rua solon de lucena sem numero centro em frente a vitta fisio", { rua: "Rua Solon de Lucena", numero: "Sem número", bairro: "Centro", referencia: "Em frente à Vitta Fisio" }],
    ["R. Antonio Cardozo, 19A, cambuinha 2. não tem referência", { rua: "Rua Antônio Cardoso", numero: "19A", bairro: "Camboinha II", referencia: "Sem referência" }],
    ["(áudio) é na rua das flores, número vinte e três, jardim manguinhos", { rua: "Rua das Flores", numero: "23", bairro: "Jardim Manguinhos" }],
    ["rua joão pires, 19 centro", { rua: "Rua João Pires", numero: "19", bairro: "Centro" }],
    ["Rua A, 5, centro", { rua: "Rua A", numero: "5", bairro: "Centro" }],
  ] as const) assert.deepEqual(check([fala], args).invented, [], fala);
});

test("cento, horário e quantidade não viram bairro nem número de casa", () => {
  const falas = ["quero um centro de salgado, 100 salgados", "entrega 16:00, rua das flores", "ou 17h"];
  assert.deepEqual(check(falas, { rua: "Rua das Flores", numero: "16", bairro: "Centro" }).invented, ["bairro", "número da casa"]);
  assert.deepEqual(check(falas, { numero: "17" }).invented, ["número da casa"]);
  assert.deepEqual(check(falas, { numero: "100" }).invented, ["número da casa"]);
});

test("'sim' à pergunta do bot vale como dito; resposta que não é sim não vale", () => {
  const pergunta = { role: "model" as const, text: "Oi! Entregamos sim. É no Centro de Cabedelo?" };
  assert.deepEqual(check(knownAddressText([pergunta, { role: "user", text: "Isso" }]), { bairro: "Centro" }).invented, []);
  assert.deepEqual(check(knownAddressText([pergunta, { role: "user", text: "e quanto fica?" }]), { bairro: "Centro" }).invented, ["bairro"]);
});
