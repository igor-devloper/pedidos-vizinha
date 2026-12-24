import assert from "node:assert/strict";
import test from "node:test";

import { gerarToque } from "../lib/painel/alarme";

test("toque de pedido novo é bem mais alto que o antigo e não estoura", () => {
  const amostras = gerarToque(48_000);
  const pico = amostras.reduce((maior, valor) => Math.max(maior, Math.abs(valor)), 0);
  const media = Math.sqrt(amostras.reduce((soma, valor) => soma + valor * valor, 0) / amostras.length);
  assert.ok(pico > 0.9 && pico <= 1, `pico ${pico}`);
  // O antigo tinha pico de 0,2 (média abaixo de 0,05).
  assert.ok(media > 0.5, `média ${media}`);
  assert.equal(Math.abs(amostras[0]) < 0.01 && Math.abs(amostras.at(-1)!) < 0.01, true);
});
