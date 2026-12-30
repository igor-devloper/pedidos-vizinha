import assert from "node:assert/strict";
import test from "node:test";
import { dayStatus, findCalendarContradictions } from "../services/whatsapp-bot/src/agent/calendar";
import {
  alreadyToldClosed, claimsBooked, claimsTalkedToOwner, closedAgreedDay, closedDayNotice, closedDayReply, explainsPaymentRule, introMessage,
  PAY_LATER_REMINDER, saysAlreadyPaid, tellsClosed, willPayLater,
} from "../services/whatsapp-bot/src/agent/unpaid-order";
import type { StoreInfo } from "../services/whatsapp-bot/src/agent/site-api";
import { buildStoreInfo, describeWeeklyHours } from "../lib/whatsapp-schedule";

const AGORA = new Date("2026-12-30T12:41:00-03:00");
const encerrada = { isOpen: false, openHour: 10, closeHour: 17, note: "Encomendas de ano novo encerradas" };
const dia = { isOpen: true, openHour: 10, closeHour: 17 };
const agenda = { 0: dia, 1: dia, 2: dia, 3: dia, 4: dia, 5: dia, 6: dia, overrides: { "2026-12-30": encerrada, "2026-12-31": encerrada } };
const info = {
  ...buildStoreInfo({ now: AGORA, operationSchedule: agenda, minimumLeadHours: 0 }),
  weekly: describeWeeklyHours(agenda),
} as unknown as StoreInfo;

const ontem = "2026-12-29 20:34:42.123+00";
const fala = (content: string, kind = "in", createdAt = ontem) => ({ kind, content, createdAt });
const conversa = [
  fala("Como faço pra encomendar pro dia 31?"),
  fala("O que você vai querer pedir?", "out"),
  fala("(áudio)\nA prefeitura paga amanhã, aí minha prima faz o pix"),
  fala("Pode ser 20 coxinhas"),
];

test("a apresentação diz que é um robô e que só o pagamento confirma", () => {
  assert.match(introMessage("Vizinha Salgateria", false), /Vizinha Bot[\s\S]*automático[\s\S]*só é confirmada depois do \*pagamento\*/);
  assert.doesNotMatch(introMessage("Vizinha Salgateria", true), /pagamento/);
});

test("reconhece quem vai pagar depois", () => {
  for (const text of ["amanhã ela faz o pix pra mim", "vou pagar depois", "tô esperando o Pix da minha prima", "quando cair o salário eu pago"]) assert.equal(willPayLater(text), true, text);
  for (const text of ["pago 50% agora e o restante depois", "pix", "quero pra amanhã", "vou pagar no pix"]) assert.equal(willPayLater(text), false, text);
  assert.equal(explainsPaymentRule(PAY_LATER_REMINDER), true);
  assert.equal(explainsPaymentRule("Anotei! Qual o horário?"), false);
});

test("caso real: a cliente volta para pagar e o dia combinado já encerrou", () => {
  const day = closedAgreedDay("Me manda teu pix", conversa, null, info, AGORA);
  assert.match(day!.label, /31\/12/);
  assert.match(closedDayNotice(day!), /NÃO tem encomenda[\s\S]*31\/12/);
  const reply = closedDayReply(day!, info, AGORA);
  assert.match(reply, /31\/12[\s\S]*encerradas[\s\S]*depois do \*pagamento\*[\s\S]*01\/01/);
  assert.equal(tellsClosed(reply), true);
  assert.deepEqual(findCalendarContradictions(reply, info, AGORA), []);
});

test("não corta quem citou outro dia, dia aberto, conversa velha ou combinada com a Vizinha", () => {
  assert.equal(closedAgreedDay("pode ser dia 05/01?", conversa, null, info, AGORA), null);
  assert.equal(closedAgreedDay("me manda o pix", [fala("quero pro dia 05/01")], null, info, AGORA), null);
  assert.equal(closedAgreedDay("me manda o pix", [...conversa, fala("[Vizinha] pode deixar, eu faço", "out")], null, info, AGORA), null);
  assert.equal(closedAgreedDay("oi", [fala("quero pro dia 31", "in", "2026-12-20 12:00:00+00")], null, info, AGORA), null);
  assert.equal(closedAgreedDay("me manda o pix", conversa, new Date("2027-01-05T15:00:00-03:00"), info, AGORA), null);
  assert.equal(alreadyToldClosed([fala("As encomendas já estão encerradas", "out", "2026-12-30 15:00:00+00")], AGORA), true);
  assert.equal(saysAlreadyPaid("já paguei ontem"), true);
  assert.equal(saysAlreadyPaid("Minha prima fez pra agora pra mim"), false);
});

test("caso real: não diz que está anotado sem pagamento", () => {
  assert.equal(claimsBooked("Você tem toda razão! Seu pedido já está anotado para o dia 31, com 100 unidades."), true);
  assert.equal(claimsBooked("Sua encomenda ainda não está confirmada."), false);
  assert.equal(claimsBooked("A encomenda só está garantida com o pagamento."), false);
  assert.equal(claimsBooked("Anotado! Retirada ou entrega?"), false);
});

test("caso real: pedir horário de retirada para um dia encerrado é barrado, menos para quem já tem pedido", () => {
  const reply = "Só me confirma quantos salgados e o horário da retirada para amanhã, dia 31!";
  assert.ok(findCalendarContradictions(reply, info, AGORA).length > 0);
  assert.deepEqual(findCalendarContradictions("Seu pedido está confirmado para 31/12 às 17:40.", info, AGORA, ["2026-12-31"]), []);
  assert.deepEqual(findCalendarContradictions("A Vizinha já vai ver o horário do dia 31 com você.", info, AGORA), []);
  assert.match(dayStatus(info, { year: 2026, month: 12, day: 31 }, AGORA).reason!, /as encomendas estão encerradas/);
});

test("o bot não diz que conversou com a Vizinha", () => {
  assert.equal(claimsTalkedToOwner("Conversei com a Vizinha para verificarmos o seu atendimento"), true);
  assert.equal(claimsTalkedToOwner("Vou chamar a Vizinha para conferir com você"), false);
});
