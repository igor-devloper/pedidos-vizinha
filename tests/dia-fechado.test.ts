import assert from "node:assert/strict";
import test from "node:test";

import { motivoDoDiaFechado } from "../lib/dia-fechado";
import { validateDeliveryDate } from "../lib/pedidos";
import { DEFAULT_OPERATION_SCHEDULE, expandDateRange, normalizeOperationSchedule } from "../lib/site-config";

const fechado = (note?: string) => ({ isOpen: false, openHour: 10, closeHour: 17, ...(note ? { note } : {}) });
const horarios = normalizeOperationSchedule({
  ...DEFAULT_OPERATION_SCHEDULE,
  overrides: {
    "2026-12-24": fechado(),
    "2026-12-28": { isOpen: true, openHour: 10, closeHour: 17 },
    ...Object.fromEntries(expandDateRange("2027-01-01", "2027-01-31").map((dia) => [dia, fechado("Recesso da vizinha.")])),
  },
});

test("data especial fechada mostra o motivo cadastrado e quando volta, mesmo depois de um mês", () => {
  assert.equal(
    motivoDoDiaFechado(horarios, "2027-01-01"),
    "Estaremos fechados na sexta-feira, 01/01. Motivo: Recesso da vizinha. O próximo dia com atendimento é terça-feira, 02/02.",
  );
  assert.match(motivoDoDiaFechado(horarios, "2027-01-02")!, /^Estaremos fechados no sábado, 02\/01\. Motivo/);
});

test("sem motivo cadastrado não inventa um; dia de folga da semana é explicado", () => {
  assert.equal(motivoDoDiaFechado(horarios, "2026-12-24"), "Estaremos fechados na quinta-feira, 24/12. O próximo dia com atendimento é sexta-feira, 25/12.");
  assert.equal(motivoDoDiaFechado(horarios, "2026-12-21"), "Não atendemos às segundas-feiras. O próximo dia com atendimento é terça-feira, 22/12.");
});

test("dia aberto, inclusive segunda aberta por exceção, não tem motivo", () => {
  assert.equal(motivoDoDiaFechado(horarios, "2026-12-31"), null);
  assert.equal(motivoDoDiaFechado(horarios, "2026-12-28"), null);
  assert.equal(motivoDoDiaFechado(horarios, ""), null);
});

test("o servidor recusa com o mesmo motivo", () => {
  assert.throws(
    () => validateDeliveryDate(new Date("2027-01-05T14:00:00-03:00"), new Date("2026-12-30T12:00:00-03:00"), 0, { operationSchedule: horarios }),
    /Motivo: Recesso da vizinha\. O próximo dia com atendimento é terça-feira, 02\/02/,
  );
});
