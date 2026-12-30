// O caso do dia 24/12/2026: data especial fechada no painel, e o bot dizendo "aberto" para uns e "fechado" para outros.
import assert from "node:assert/strict";
import test from "node:test";

import { DEFAULT_OPERATION_SCHEDULE } from "../lib/site-config";
import { buildStoreInfo, checkSchedule, describeWeeklyHours } from "../lib/whatsapp-schedule";
import {
  calendarLines, calendarNotice, calendarReply, dayStatus, findCalendarContradictions, mentionedDates,
} from "../services/whatsapp-bot/src/agent/calendar.js";
import { nameFromProfile } from "../services/whatsapp-bot/src/agent/customer-name.js";
import { resolveDate } from "../services/whatsapp-bot/src/agent/dates.js";
import type { SiteApi, StoreInfo } from "../services/whatsapp-bot/src/agent/site-api.js";
import type { DraftState } from "../services/whatsapp-bot/src/agent/state.js";
import { executeTool, type ToolDeps } from "../services/whatsapp-bot/src/agent/tools.js";

const closed = { isOpen: false, openHour: 10, closeHour: 17, note: "Encomendas de natal encerradas" };
// O mesmo cadastro que estava no painel em produção.
const SCHEDULE = {
  ...DEFAULT_OPERATION_SCHEDULE,
  0: { isOpen: true, openHour: 8, closeHour: 13 }, 1: { isOpen: false, openHour: 10, closeHour: 17 },
  2: { isOpen: true, openHour: 10, closeHour: 17 }, 3: { isOpen: true, openHour: 7, closeHour: 23 },
  4: { isOpen: true, openHour: 10, closeHour: 18 }, 5: { isOpen: true, openHour: 10, closeHour: 17 },
  6: { isOpen: true, openHour: 10, closeHour: 20 },
  overrides: {
    "2026-12-23": closed, "2026-12-24": closed, "2026-12-25": closed,
    "2026-12-31": { isOpen: true, openHour: 10, closeHour: 16, note: "Véspera de ano novo" },
  },
};
const at = (iso: string) => new Date(`${iso}-03:00`);
const DIA_23 = at("2026-12-23T11:46:00");
const DIA_24 = at("2026-12-24T09:00:00");

function info(now: Date, options: { closedByOwner?: boolean; old?: boolean; lead?: number } = {}): StoreInfo {
  const base = buildStoreInfo({ now, operationSchedule: SCHEDULE, minimumLeadHours: options.lead ?? 0, storeOpenManually: !options.closedByOwner });
  return {
    ...base, specialDays: options.old ? undefined : base.specialDays, allowMultipleOrdersPerSlot: true,
    weekly: describeWeeklyHours(SCHEDULE), deliveryFees: [],
  };
}

function tool(now: Date, options: Parameters<typeof info>[1] = {}) {
  let draft = { id: "d", phone: "", items: [], stage: "COLLECTING", scheduledAt: null } as unknown as DraftState;
  const api = {
    async storeInfo() { return info(now, options); },
    async checkSchedule(iso: string) {
      const result = checkSchedule(new Date(iso), { now, operationSchedule: SCHEDULE, minimumLeadHours: 0, storeOpenManually: !options.closedByOwner });
      return result.ok ? { ok: true } : { ok: false, reason: result.reason, suggestions: result.suggestions };
    },
  } as unknown as SiteApi;
  const deps = {
    products: [], getDraft: () => draft, api, now: () => now,
    async patchDraft(patch: Record<string, unknown>) { draft = { ...draft, ...patch } as DraftState; return draft; },
  } as unknown as ToolDeps;
  return (args: Record<string, unknown>) => executeTool("verificar_data_hora", args, deps);
}

test("24/12 fechado: a ferramenta dá a MESMA resposta com e sem horário, de qualquer jeito que o dia for dito", async () => {
  const ways = [
    { dia_relativo: "amanha" }, { data: "2026-12-24" }, { data: "24/12" }, { data: "24/12/2026" },
    { dia_da_semana: "quinta" }, { data: "amanha" }, { data: "2024-12-24" },
  ];
  for (const way of ways) for (const hora of [undefined, "17:00", "11:00"]) {
    const result = await tool(DIA_23)({ ...way, hora });
    assert.equal(result.ok, false, JSON.stringify({ way, hora }));
    assert.match(String(result.erro), /24\/12\/2026.*Encomendas de natal encerradas/);
    assert.doesNotMatch(JSON.stringify(result.sugestoes), /24\/12|25\/12/, "não sugere dia fechado");
    assert.match(JSON.stringify(result.sugestoes), /26\/12/);
  }
  for (const hora of [undefined, "17:00"]) assert.equal((await tool(DIA_24)({ dia_relativo: "hoje", hora })).ok, false);
});

test("site antigo (sem as datas dia a dia): o bot confirma com o site antes de dizer que está aberto", async () => {
  assert.equal((await tool(DIA_23, { old: true })({ dia_relativo: "amanha" })).ok, false);
  assert.equal((await tool(DIA_23, { old: true })({ data: "26/12" })).ok, true);
});

test("dia aberto continua aberto, com o horário da data especial", async () => {
  assert.equal((await tool(DIA_23)({ data: "31/12" })).janelaDisponivel, "das 10h às 16h");
  assert.equal((await tool(DIA_23)({ dia_da_semana: "sábado" })).janelaDisponivel, "das 10h às 20h");
  assert.equal((await tool(DIA_23)({ data: "31/12", hora: "17h" })).ok, false);
  assert.equal((await tool(DIA_23)({ data: "31/12", hora: "15h" })).ok, true);
  // Hoje, com o dia correndo: a janela começa agora.
  assert.equal((await tool(at("2026-12-26T16:36:00"))({ dia_relativo: "hoje" })).janelaDisponivel, "das 16:40 às 20h");
  assert.equal((await tool(at("2026-12-26T16:36:00"))({ dia_relativo: "hoje", periodo: "tarde" })).janelaDisponivel, "das 16:40 às 18h");
});

test("loja fechada pela chave do painel só muda o dia de hoje", async () => {
  const today = at("2026-12-26T11:00:00");
  assert.equal((await tool(today, { closedByOwner: true })({ dia_relativo: "hoje" })).ok, false);
  assert.equal((await tool(today, { closedByOwner: true })({ dia_relativo: "amanha" })).ok, true);
});

test("motivo da recusa no site: fala da data especial, e não 'não atendemos às quintas' nem '0 horas'", () => {
  const input = { now: DIA_23, operationSchedule: SCHEDULE, minimumLeadHours: 0 };
  const special = checkSchedule(at("2026-12-24T17:00:00"), input);
  assert.ok(!special.ok && /24\/12\) estaremos fechados \(Encomendas de natal/.test(special.reason));
  const past = checkSchedule(at("2024-12-24T17:00:00"), input);
  assert.ok(!past.ok && /já passaram/.test(past.reason));
});

test("ano errado e dia que acabou de passar", async () => {
  const wrongYear = resolveDate(DIA_23, { data: "2024-12-26" });
  assert.ok(wrongYear.ok && wrongYear.date.year === 2026);
  assert.equal(resolveDate(DIA_23, { data: "31/02" }).ok, false);
  assert.match(String((await tool(DIA_23)({ data: "2026-12-20" })).erro), /já passou/);
  const january = resolveDate(DIA_23, { data: "10/01" });
  assert.ok(january.ok && january.date.year === 2027);
});

test("datas citadas pelo cliente", () => {
  const dates = (text: string, now = DIA_23) => mentionedDates(text, now, { weekdays: true }).flat().map((d) => `${d.day}/${d.month}/${d.year}`);
  assert.deepEqual(dates("Tem horário pra dia 24?"), ["24/12/2026"]);
  assert.deepEqual(dates("entregar no dia 24 /12 /26 no horário das 17: 00 horas?"), ["24/12/2026"]);
  assert.deepEqual(dates("pra amanhã de manhã"), ["24/12/2026"]);
  assert.deepEqual(dates("encomenda para o natal"), ["24/12/2026", "25/12/2026"]);
  assert.deepEqual(dates("ano novo"), ["31/12/2026", "1/1/2027"]);
  assert.deepEqual(dates("dia 5"), ["5/1/2027"]);
  assert.deepEqual(dates("sábado às 15h"), ["26/12/2026"]);
  assert.deepEqual(dates("1/2 cento de coxinha, pago a segunda metade depois"), []);
});

test("o modelo recebe a situação oficial dos dias citados e a agenda completa", () => {
  const notice = calendarNotice("Consegue fazer um cento de salgado pra amanhã?", info(DIA_23), DIA_23)!;
  assert.match(notice, /24\/12\/2026 \(amanhã\): NÃO aceita pedido, as encomendas estão encerradas \(Encomendas de natal/);
  assert.match(notice, /26\/12/);
  assert.equal(calendarNotice("quanto é o cento?", info(DIA_23), DIA_23), null);

  const lines = calendarLines(info(DIA_24), DIA_24);
  assert.match(lines[0], /24\/12\/2026 \(hoje\): NÃO aceita pedido.*véspera de Natal/);
  assert.match(lines[2], /26\/12\/2026: ABERTO, aceita pedido das 10h às 20h/);
});

test("respostas reais erradas são barradas antes de sair", () => {
  const wrong: Array<[string, Date]> = [
    ["Amanhã (quinta-feira, 24/12) funcionamos das 10h às 18h. Qual horário você prefere retirar ou receber?", DIA_23],
    ["Seja muito bem-vinda! Conseguimos fazer sim para amanhã.", DIA_23],
    ["Amanhã (24/12) estamos funcionando das 10h às 18h. Qual horário você prefere para a retirada?", DIA_23],
    ["Qual horário você prefere para a retirada amanhã?", DIA_23],
    ["Hoje estamos abertos até as 18h!", DIA_24],
    ["Estamos aceitando encomendas para o Natal sim!", DIA_23],
    ["O Natal já passou, mas estamos recebendo encomendas para os próximos dias!", DIA_23],
    ["No dia 26/12 estaremos fechados.", DIA_23],
    ["Infelizmente não abrimos dia 31.", DIA_23],
  ];
  for (const [reply, now] of wrong) assert.ok(findCalendarContradictions(reply, info(now), now).length > 0, reply);
});

test("respostas reais certas passam", () => {
  const right: Array<[string, Date]> = [
    ["Infelizmente as encomendas para o dia 25/12 já estão encerradas, pois estaremos fechados.\n\nTemos vagas para outros dias, como sábado (26/12) e domingo (27/12).", DIA_23],
    ["Amanhã (quinta-feira) estamos fechados (as encomendas de Natal encerraram), mas temos o sábado (26/12) e outros dias disponíveis. Gostaria de agendar para qual dia?", DIA_23],
    ["Quinta-feira (24/12) infelizmente não teremos atendimento, pois as encomendas de Natal já estão encerradas.\nTemos horários disponíveis a partir do próximo sábado (26/12).", DIA_23],
    ["Hoje estamos fechados, mas aceitamos encomendas para outros dias.", DIA_24],
    ["Hoje a loja está fechada e temos vaga dia 26/12.", DIA_24],
    ["As encomendas de Natal já encerraram, mas estamos aceitando para os próximos dias (como sábado, domingo e ano novo).", DIA_23],
    ["Dia 31/12 abrimos das 10h às 16h. Qual horário fica bom?", DIA_23],
    ["Dia 26/12 às 22h não atendemos, só até as 20h.", DIA_23],
    ["Seu pedido para 24/12 está confirmado!", DIA_23],
    ["Hoje já encerramos, estamos fechados. Amanhã abrimos às 8h.", at("2026-12-26T20:30:00")],
    ["Que delícia! Quais sabores você prefere?", DIA_24],
  ];
  for (const [reply, now] of right) assert.deepEqual(findCalendarContradictions(reply, info(now), now).map((c) => c.sentence), [], reply);
});

test("se o modelo insistir no erro, o código responde a verdade", () => {
  const reply = calendarReply([dayStatus(info(DIA_23), { year: 2026, month: 12, day: 24 }, DIA_23)], info(DIA_23), DIA_23);
  assert.match(reply, /24\/12\/2026 \(amanhã\): as encomendas estão encerradas \(Encomendas de natal encerradas\)/);
  assert.match(reply, /26\/12/);
  assert.deepEqual(findCalendarContradictions(reply, info(DIA_23), DIA_23), []);
});

test("nome do perfil do WhatsApp: usa o que parece nome de gente", () => {
  assert.equal(nameFromProfile("Maria José 💛"), "Maria José");
  assert.equal(nameFromProfile("ANA paula da SILVA"), "Ana Paula da Silva");
  assert.equal(nameFromProfile("~ João ~"), "João");
  for (const bad of [null, "", "💛🧡", ".", "83 98888-7777", "Doces da Lu", "Deus é fiel", "Loja Top", "Jú", "@fulana", "Mãe do Theo"]) {
    assert.equal(nameFromProfile(bad), null, String(bad));
  }
});
