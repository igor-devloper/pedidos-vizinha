import assert from "node:assert/strict";
import test from "node:test";

import { DEFAULT_OPERATION_SCHEDULE } from "../lib/site-config";
import { buildStoreInfo, describeWeeklyHours } from "../lib/whatsapp-schedule";
import type { AgentProduct } from "../services/whatsapp-bot/src/agent/cart.js";
import type { StoreInfo } from "../services/whatsapp-bot/src/agent/site-api.js";
import { prepararAviso } from "../services/whatsapp-bot/src/aviso-vagas.js";

const at = (iso: string) => new Date(`${iso}-03:00`);
const cento = {
  id: "cento", nome: "Cento", categoria: "CENTO", saboresSugeridos: ["Coxinha", "Risole misto", "Pão delícia", "Churros"], comboItens: [],
} as unknown as AgentProduct;
const MODELO = "{ola} Abrimos vagas para {dia:2026-12-31}!\n{sabores}";

function loja(agora: Date, extra: Partial<StoreInfo> = {}, overrides = {}, aberta = true): StoreInfo {
  const operationSchedule = { ...DEFAULT_OPERATION_SCHEDULE, overrides };
  return {
    ...buildStoreInfo({ now: agora, operationSchedule, minimumLeadHours: 0, storeOpenManually: aberta }),
    allowMultipleOrdersPerSlot: true, weekly: describeWeeklyHours(operationSchedule), deliveryFees: [],
    estoque: { esgotados: ["Pão delícia"], livres: { coxinha: 500, "risole misto": 25, "pao delicia": 90, churros: 20 } }, ...extra,
  };
}
const preparar = (iso: string, ...resto: [Partial<StoreInfo>?, object?, boolean?]) => prepararAviso(MODELO, loja(at(iso), ...resto), [cento], at(iso));

test("texto com o nome, o dia certo e só o salgado que dá para vender", () => {
  const vespera = preparar("2026-12-30T19:00:00");
  assert.ok(vespera.situacao === "ok");
  assert.equal(vespera.texto("Maria José"), "Oi, Maria! 😊 Abrimos vagas para amanhã, 31/12!\n• Coxinha\n• Risole misto");
  assert.match(vespera.texto(null), /^Oi! 😊 Abrimos/);
  const noDia = preparar("2026-12-31T09:00:00");
  assert.ok(noDia.situacao === "ok");
  assert.match(noDia.texto(null), /para hoje, 31\/12!/);
});

test("espera: de madrugada, dia fechado, loja desligada hoje, sem estoque", () => {
  assert.equal(preparar("2026-12-30T22:30:00").situacao, "esperar");
  assert.equal(preparar("2026-12-31T06:00:00").situacao, "esperar");
  assert.equal(preparar("2026-12-30T19:00:00", {}, { "2026-12-31": { isOpen: false, openHour: 10, closeHour: 17 } }).situacao, "esperar");
  assert.equal(preparar("2026-12-31T09:00:00", {}, {}, false).situacao, "esperar");
  assert.equal(preparar("2026-12-30T19:00:00", { estoque: null }).situacao, "esperar");
  assert.equal(preparar("2026-12-30T19:00:00", { estoque: { esgotados: [], livres: { coxinha: 10 } } }).situacao, "esperar");
});

test("encerra: perto de fechar, dia que passou ou mensagem sem o dia", () => {
  assert.equal(preparar("2026-12-31T18:00:00").situacao, "encerrar");
  assert.equal(preparar("2027-01-01T09:00:00").situacao, "encerrar");
  assert.equal(prepararAviso("Oi", loja(at("2026-12-30T19:00:00")), [cento], at("2026-12-30T19:00:00")).situacao, "encerrar");
});
