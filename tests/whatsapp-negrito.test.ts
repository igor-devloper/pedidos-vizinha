import assert from "node:assert/strict";
import test from "node:test";

import { sanitizeReply } from "../services/whatsapp-bot/src/agent/facts.js";
import { formatWhatsAppText } from "../services/whatsapp-bot/src/whatsapp-format.js";

test("negrito do modelo sai com um asterisco só", () => {
  assert.equal(sanitizeReply("Prefere pagar **50% ou 100%**, no **Pix ou cartão**?"), "Prefere pagar *50% ou 100%*, no *Pix ou cartão*?");
  assert.equal(sanitizeReply("## Pedido\n*ok*"), "Pedido\n*ok*");
});

test("o código Pix não é alterado: os três asteriscos fazem parte dele", () => {
  const pix = "00020126360014br.gov.bcb.pix0114+5583900000000520400005303986540550.505802BR5910LOJA TESTE6008CABEDELO62070503***6304ABCD";
  assert.equal(formatWhatsAppText(pix), pix);
});
