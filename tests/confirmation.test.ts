import assert from "node:assert/strict";
import test from "node:test";

import { isClearConfirmation } from "../services/whatsapp-bot/src/agent/tools.js";

test("reconhece confirmações do jeito que o cliente fala", () => {
  for (const text of ["sim", "Sim!", "Show tudo certo", "show", "pode confirmar", "tudo certo", "Beleza, pode gerar", "top", "ok", "Pode fechar", "isso mesmo", "tente novamente"]) {
    assert.equal(isClearConfirmation(text), true, text);
  }
});

test("não confirma quando há dúvida ou pedido de mudança", () => {
  for (const text of ["não", "sim mas troca o horário", "espera", "quero mudar o endereço", "cancela", "quanto fica?", "show de bola, mas errado"]) {
    assert.equal(isClearConfirmation(text), false, text);
  }
});

test("'sim' junto com mudança ou pergunta não fecha o pedido", () => {
  for (const text of ["Sim\nPode ser pra as 17hrs?", "sim, pode ser amanhã", "sim, no cartão", "ok, coloca mais 10 coxinhas", "pode ser às 15h", "sim, quanto fica?", "Sim. Queria trocar para entrega"]) {
    assert.equal(isClearConfirmation(text), false, text);
  }
  for (const text of ["Sim, boa tarde", "sim, 100%", "Sim, pode mandar o pix. Obrigada!", "Pode confirmar sim"]) {
    assert.equal(isClearConfirmation(text), true, text);
  }
});

test("repetir a forma de pagamento do resumo não impede a confirmação; trocar impede", () => {
  assert.equal(isClearConfirmation("cartão\nsim", "CARTAO_CREDITO"), true);
  assert.equal(isClearConfirmation("Sim, no cartão de crédito", "CARTAO_CREDITO"), true);
  assert.equal(isClearConfirmation("sim, no pix", "PIX"), true);
  assert.equal(isClearConfirmation("sim, no cartão", "PIX"), false);
  assert.equal(isClearConfirmation("sim, no débito", "CARTAO_CREDITO"), false);
  assert.equal(isClearConfirmation("cartão", "CARTAO_CREDITO"), false);
});
