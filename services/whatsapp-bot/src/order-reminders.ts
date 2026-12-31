// Lembretes para quem parou no meio: pedido começado e não fechado, ou pedido criado e não pago.
// Regras para ajudar sem incomodar: no máximo dois lembretes por parada, só em horário de dia, nunca com a
// Vizinha na conversa, nunca para quem desistiu. O texto é montado pelo código, com os dados reais do pedido.

import { dayStatus, describeOpenDays, hasCalendar, nextOpenDays } from "./agent/calendar.js";
import { describeCart, type AgentProduct } from "./agent/cart.js";
import { localParts } from "./agent/dates.js";
import { stripAccents } from "./agent/name-matching.js";
import { stockShortage, stockShortageMessage } from "./agent/stock-notice.js";
import type { StoreInfo } from "./agent/site-api.js";
import { formatScheduledAt, missingFields, parseLines, type DraftState } from "./agent/state.js";

export type ReminderKind = "pedido" | "pagamento" | "estoque";

export type ReminderCandidate = {
  draft: DraftState;
  /** Pedido já criado a partir deste rascunho, ainda sem pagamento. */
  order: { id: string; code: string; amount: number; createdAt: Date; pix: string | null; pixExpiresAt: Date | null; checkoutUrl: string | null } | null;
  /** Últimas mensagens da conversa, da mais antiga para a mais nova. */
  messages: Array<{ kind: "in" | "out"; content: string; createdAt: Date }>;
  /** Última vez que a Vizinha devolveu a conversa ao bot. */
  resumedAt?: Date | null;
  /** Lembretes já enviados nesta conversa nas últimas 24 horas. */
  sent: Array<{ kind: ReminderKind; anchor: string; step: number; sentAt: Date }>;
};

export type Reminder = { kind: ReminderKind; step: 1 | 2; anchor: string; clearSchedule: boolean; texts: string[] };

const MINUTE = 60_000;
export const FIRST_AFTER_MINUTES = 15;
/** Pix (ou link) enviado e não pago. O Pix vence em 2 horas: precisa ser cedo. */
export const PAYMENT_AFTER_MINUTES = 10;
/** Retirada ou entrega em menos de 2 horas: esperar mais seria tarde. */
const SOON_AFTER_MINUTES = 10;
const SOON_WINDOW_MINUTES = 2 * 60;
const SECOND_AFTER_MINUTES = 4 * 60;
/** Quem disse "vou ver e te aviso" ganha mais tempo antes do lembrete. */
const SOFT_WAIT_MINUTES = 3 * 60;
const MAX_IDLE_HOURS = 24;
const MAX_PER_DAY = 3;
const DAY_START_HOUR = 8;
const DAY_END_HOUR = 20;
/** Quem acabou de receber o Pix está com o celular na mão: aqui dá para lembrar até mais tarde. */
const PAYMENT_END_HOUR = 22;

const GAVE_UP = /^\s*n(ao)?\s*[.!]*\s*$|\bnao (quero|preciso|precisa|vou querer|da certo|vai dar|rola|obrigad\w*)\b|\bcancel\w*|\bdesist\w*|\bdeixa (pra|para) (la|proxima|outr\w*)|\bfica (pra|para) (a )?(proxima|outr\w*)|\bso (pro|para o|pra o)? ?natal\b/;
const WILL_RETURN = /\b(depois|mais tarde|vou (ver|pensar|pesquisar|falar|conferir|confirmar|olhar)|(te|lhe) (aviso|falo|retorno|chamo|confirmo)|qualquer coisa|obrigad\w*|obg|valeu)\b/;
const SENT_PROOF = /comprovante|\bja (paguei|fiz o pix|transferi|mandei o pix)\b|\bpix (feito|enviado|realizado)\b/;

const plain = (text: string) => stripAccents(text).toLowerCase();
const money = (value: number) => value.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const firstName = (name: string | null) => name?.trim().split(/\s+/)[0] || "";

/** "Falta só: ..." em palavras de cliente. */
function askFor(missing: string[]) {
  const asks: string[] = [];
  const has = (pattern: RegExp) => missing.some((field) => pattern.test(field));
  if (has(/^itens/)) asks.push("o que você quer pedir");
  if (has(/sabores/)) asks.push("os sabores e quanto de cada");
  if (has(/entrega ou retirada/)) asks.push("se é *retirada* ou *entrega*");
  if (has(/rua|número|bairro/)) asks.push("o endereço (rua, número e bairro)");
  if (has(/data/)) asks.push("o dia e o horário");
  if (has(/50%/)) asks.push("se paga *50%* ou *100%* agora");
  if (has(/forma de pagamento/)) asks.push("se é no *Pix* ou *cartão*");
  if (has(/nome/)) asks.push("seu nome");
  return asks;
}

const stockAnchor = (lastInAt: Date) => `estoque@${lastInAt.toISOString()}`;

/**
 * Já viu o resumo, ainda não confirmou, e outro cliente levou o salgado: avisa na hora, uma vez por parada.
 * `products` precisa ter passado por `applyStock`.
 */
export function decideStockNotice(candidate: ReminderCandidate, products: AgentProduct[], now: Date): Reminder | null {
  const { draft, order, messages } = candidate;
  const { hour } = localParts(now);
  if (order || draft.stage !== "AWAITING_CONFIRMATION" || !draft.summarySentAt) return null;
  if (hour < DAY_START_HOUR || hour >= DAY_END_HOUR) return null;
  if (draft.scheduledAt && new Date(draft.scheduledAt).getTime() < now.getTime()) return null;
  // Se a última palavra é do cliente, quem responde é o atendimento, que confere o estoque de novo.
  if (messages.at(-1)?.kind !== "out") return null;
  const lastInAt = messages.filter((message) => message.kind === "in").at(-1)?.createdAt;
  if (!lastInAt) return null;
  if (messages.some((message) => message.kind === "in" && lastInAt.getTime() - message.createdAt.getTime() < 10 * MINUTE && GAVE_UP.test(plain(message.content)))) return null;
  const anchor = stockAnchor(lastInAt);
  if (candidate.sent.some((item) => item.anchor === anchor)) return null;
  const lines = parseLines(draft);
  const shortage = stockShortage(products, lines);
  if (!shortage.length) return null;
  return { kind: "estoque", step: 1, anchor, clearSchedule: false, texts: [stockShortageMessage(shortage, products, lines, draft.customerName)] };
}

export function decideReminder(candidate: ReminderCandidate, products: AgentProduct[], info: StoreInfo, now: Date): Reminder | null {
  const { draft, order, messages } = candidate;
  const { hour } = localParts(now);
  if (hour < DAY_START_HOUR || hour >= (order ? PAYMENT_END_HOUR : DAY_END_HOUR)) return null;
  if (candidate.sent.length >= MAX_PER_DAY) return null;

  // Só quando a bola está com o cliente, e sem a Vizinha na conversa.
  const last = messages.at(-1);
  if (!last || last.kind !== "out") return null;
  const dayAgo = now.getTime() - 24 * 60 * MINUTE;
  // Retomar o bot devolve a conversa: só conta o que ela escreveu depois disso.
  const resumedAt = candidate.resumedAt?.getTime() ?? 0;
  if (messages.some((message) => message.content.startsWith("[Vizinha]") && message.createdAt.getTime() > Math.max(dayAgo, resumedAt))) return null;

  const lastInAt = messages.filter((message) => message.kind === "in").at(-1)?.createdAt ?? null;
  if (!lastInAt) return null;
  // Tudo o que o cliente disse na última vez que falou (várias mensagens seguidas contam juntas).
  const said = messages
    .filter((message) => message.kind === "in" && lastInAt.getTime() - message.createdAt.getTime() < 10 * MINUTE)
    .map((message) => plain(message.content));
  if (said.some((text) => GAVE_UP.test(text))) return null;

  const since = Math.max(lastInAt.getTime(), order?.createdAt.getTime() ?? 0, resumedAt);
  const idleMinutes = (now.getTime() - since) / MINUTE;
  if (idleMinutes > MAX_IDLE_HOURS * 60) return null;

  const kind: ReminderKind = order ? "pagamento" : "pedido";
  const anchor = `${order?.id ?? "rascunho"}@${lastInAt.toISOString()}`;
  const previous = candidate.sent.filter((item) => item.anchor === anchor);
  const first = previous.find((item) => item.step === 1);
  if (previous.some((item) => item.step === 2)) return null;
  const step = first ? 2 : 1;
  const soft = !order && said.some((text) => WILL_RETURN.test(text));
  const scheduled = draft.scheduledAt ? new Date(draft.scheduledAt).getTime() : 0;
  const soon = scheduled > now.getTime() && scheduled - since < SOON_WINDOW_MINUTES * MINUTE;
  if (idleMinutes < (order ? PAYMENT_AFTER_MINUTES : soft ? SOFT_WAIT_MINUTES : soon ? SOON_AFTER_MINUTES : FIRST_AFTER_MINUTES)) return null;
  if (first && (now.getTime() - first.sentAt.getTime()) / MINUTE < SECOND_AFTER_MINUTES) return null;
  // Quem disse que volta a falar recebe um lembrete só.
  if (soft && step === 2) return null;

  const name = firstName(draft.customerName);
  const hello = name ? `Oi, ${name}! 😊` : "Oi! 😊";

  if (order) {
    if (messages.some((message) => message.kind === "in" && message.createdAt >= order.createdAt && SENT_PROOF.test(plain(message.content)))) return null;
    if (draft.scheduledAt && new Date(draft.scheduledAt).getTime() < now.getTime()) return null;
    const proof = "Se você já pagou, me manda o comprovante por aqui que a Vizinha confere. 🙏";
    if (order.pix) {
      if (order.pixExpiresAt && order.pixExpiresAt.getTime() < now.getTime() + 10 * MINUTE) return null;
      return {
        kind, step, anchor, clearSchedule: false,
        texts: [
          `${hello} Seu pedido *#${order.code}* está quase lá! 💜 Só falta o Pix de *${money(order.amount)}* para eu confirmar.\n\nPrecisa de ajuda para pagar? Me chama aqui. ${proof}\n\nO código para copiar e colar vai aqui embaixo:`,
          order.pix,
        ],
      };
    }
    if (!order.checkoutUrl) return null;
    return {
      kind, step, anchor, clearSchedule: false,
      texts: [`${hello} Seu pedido *#${order.code}* está salvo, só falta o pagamento de *${money(order.amount)}* para a gente confirmar:\n${order.checkoutUrl}\n\n${proof}`],
    };
  }

  const lines = parseLines(draft);
  if (lines.length === 0) return null;
  // Nunca convida a fechar o que acabou: no lugar do lembrete vai o aviso, se ele ainda não foi.
  const shortage = stockShortage(products, lines);
  if (shortage.length) {
    const stock = stockAnchor(lastInAt);
    if (candidate.sent.some((item) => item.anchor === stock)) return null;
    return { kind: "estoque", step: 1, anchor: stock, clearSchedule: false, texts: [stockShortageMessage(shortage, products, lines, draft.customerName)] };
  }
  const cart = describeCart(products, lines);
  if (cart.itens.length === 0) return null;
  const items = cart.itens.map((item) => `• ${item.unidades} ${item.produto}`).join("\n");

  // O dia escolhido pode ter fechado (ou passado) enquanto o cliente pensava.
  let scheduleNote = "";
  let clearSchedule = false;
  if (draft.scheduledAt) {
    const when = new Date(draft.scheduledAt);
    const { year, month, day } = localParts(when);
    const status = hasCalendar(info) ? dayStatus(info, { year, month, day }, now) : null;
    if (when.getTime() < now.getTime() || (status && !status.open)) {
      const options = describeOpenDays(nextOpenDays(info, now));
      if (!options.length) return null;
      clearSchedule = true;
      scheduleNote = `\n\nPara o dia que você tinha escolhido não dá mais. Ainda tenho vaga: ${options.join("; ")}.`;
    }
  }

  if (step === 1 && draft.stage === "AWAITING_CONFIRMATION" && !clearSchedule) {
    return {
      kind, step, anchor, clearSchedule,
      texts: [`${hello} Seu pedido está prontinho para fechar:\n${items}\n📅 ${formatScheduledAt(draft.scheduledAt)}\n\nPosso confirmar? É só responder *sim* que eu já mando o pagamento.`],
    };
  }

  const asks = askFor(missingFields(clearSchedule ? { ...draft, scheduledAt: null } : draft, products));
  if (step === 2) {
    return {
      kind, step, anchor, clearSchedule,
      texts: [`${hello} Ainda quer fazer seu pedido?\n${items}${scheduleNote}\n\n${asks.length ? askLine(asks) : "É só responder *sim* que eu fecho para você."} Se mudou de ideia, sem problema, é só me avisar. 💛`],
    };
  }
  return {
    kind, step, anchor, clearSchedule,
    texts: [`${hello} Seu pedido ficou guardado aqui:\n${items}${scheduleNote}\n\n${asks.length ? askLine(asks) : "Posso confirmar? É só responder *sim*."}`],
  };
}

function askLine(asks: string[]) {
  return asks.length <= 2
    ? `Para fechar, falta só me dizer ${asks.join(" e ")}.`
    : `Para fechar, me diz (pode ser tudo de uma vez):\n${asks.map((ask) => `• ${ask}`).join("\n")}`;
}

