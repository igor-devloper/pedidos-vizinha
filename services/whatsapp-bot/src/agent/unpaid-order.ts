// Encomenda só existe depois de paga. Caso real: a cliente combinou o dia 31 e disse que a prima pagaria no dia seguinte.
// Quando voltou pedindo o Pix, as encomendas já estavam encerradas, e o bot disse "seu pedido já está anotado para o dia 31".

import { describeOpenDays, dayStatus, mentionedDates, nextOpenDays, type DayStatus } from "./calendar.js";
import { localParts } from "./dates.js";
import { stripAccents } from "./name-matching.js";
import type { StoreInfo } from "./site-api.js";

export const BOT_NAME = "Vizinha Bot";
/** Depois disso é outra conversa: o bot se apresenta de novo. */
export const INTRO_VALID_DAYS = 3;
const AGREED_DAY_VALID_MS = 3 * 86_400_000;

const plain = (text: string) => stripAccents(text).toLowerCase();

/** Vai antes da primeira resposta: o cliente precisa saber que não fala com uma pessoa. */
export function introMessage(businessName: string, hasPaidOrder: boolean) {
  const intro = `Olá! Eu sou a *${BOT_NAME}* 🤖, o atendimento automático da ${businessName}. É comigo que você faz a sua encomenda por aqui.`;
  return hasPaidOrder ? intro : `${intro}\n\n⚠️ A encomenda só é confirmada depois do *pagamento*.`;
}

/** O cliente vai pagar outra hora ("minha prima faz o Pix amanhã", "tô esperando cair o pagamento")? */
export function willPayLater(message: string) {
  const text = plain(message);
  // "50% agora e o restante depois" é a forma normal de pagar.
  if (!/\b(pix|pag\w+|deposit\w+|transfer\w+|dinheiro|salario)\b/.test(text) || /\b(restante|resto|metade|50)\b/.test(text)) return false;
  return /\b(amanha|depois|mais tarde|semana que vem|(esperando|aguardando|quando) (?:\w+ ){0,4}(pix|pag\w+|cair|receber|dinheiro|salario))\b/.test(text);
}

export const PAY_LATER_REMINDER = "⚠️ Só para lembrar: a encomenda só é confirmada com o *pagamento*. Até lá a data não fica reservada, e as encomendas podem encerrar antes.";

/** A resposta já avisa que sem pagamento não há encomenda? */
export const explainsPaymentRule = (reply: string) =>
  /\b(so|somente|apenas)\b[^.!?\n]*\b(confirm|garant|reserv)\w*[^.!?\n]*\b(pag|pix)\w*|\b(depois|apos|mediante|com) (d?o )?pagamento\b/.test(plain(reply));

export const saysAlreadyPaid = (message: string) =>
  /comprovante|\bja (paguei|pagou|pagamos|fiz o pix|transferi|mandei o pix|fez o pix)\b|\bpix (feito|enviado|realizado|pago)\b/.test(plain(message));

/** A resposta trata como certa uma encomenda que ninguém pagou? */
export function claimsBooked(reply: string) {
  return plain(reply).split(/[.!?;\n]+/).some((sentence) =>
    /\b(pedido|encomenda)\b[^,]*\b(esta|ficou|foi|ja)\s+(tudo\s+)?(anotad|garantid|reservad|confirmad|agendad)[oa]\b/.test(sentence)
    && !/\b(nao|nenhum|nenhuma|so|somente|apenas|quando|assim que|depois|apos)\b/.test(sentence));
}

/** "Conversei com a Vizinha e...": o bot só avisa a dona, nunca conversa com ela. */
export const claimsTalkedToOwner = (reply: string) =>
  /\b(conversei|falei|confirmei|verifiquei|chequei|conferi|consultei)\s+(isso\s+|aqui\s+)?(com\s+)?a\s+vizinha\b/.test(plain(reply));

type Logged = { kind: string; content: string; createdAt: string | Date };

/** "2026-12-29 17:34:42.12+00", como o Postgres escreve. */
function toDate(value: string | Date) {
  return value instanceof Date ? value : new Date(value.replace(" ", "T").replace(/([+-]\d{2})$/, "$1:00"));
}

/**
 * O dia que o cliente queria e que fechou para encomendas. "Amanhã" conta a partir de quando ele escreveu.
 * Null se o dia ainda abre, se ele citou outra data agora ou se a Vizinha está na conversa.
 */
export function closedAgreedDay(
  message: string,
  messages: Logged[],
  scheduledAt: Date | string | null | undefined,
  info: StoreInfo,
  now: Date,
): DayStatus | null {
  if (mentionedDates(message, now, { weekdays: true }).length) return null;
  const recent = messages.filter((entry) => now.getTime() - toDate(entry.createdAt).getTime() < AGREED_DAY_VALID_MS);
  if (recent.some((entry) => entry.content.startsWith("[Vizinha]"))) return null;

  const judge = (dates: ReturnType<typeof mentionedDates>[number]) => {
    const statuses = dates.map((date) => dayStatus(info, date, now));
    return statuses.every((status) => !status.open) ? statuses[0] ?? null : null;
  };
  if (scheduledAt) {
    const { year, month, day } = localParts(new Date(scheduledAt));
    return judge([{ year, month, day }]);
  }
  for (const entry of [...recent].reverse()) {
    // "Ela paga amanhã" é o dia do pagamento, não o da encomenda.
    if (entry.kind !== "in" || /\b(pix|pag\w+)\b/.test(plain(entry.content))) continue;
    const group = mentionedDates(entry.content, toDate(entry.createdAt), { weekdays: true }).at(-1);
    if (group) return judge(group);
  }
  return null;
}

/** O bot já avisou que encerrou? Então não repete a cada mensagem. */
export const alreadyToldClosed = (messages: Logged[], now: Date) =>
  messages.some((entry) => entry.kind === "out" && now.getTime() - toDate(entry.createdAt).getTime() < 86_400_000 && tellsClosed(entry.content));

export const tellsClosed = (reply: string) =>
  /\bencerr(ad[oa]s?|aram|ou|amos)\b|\bfechad[oa]s?\b|\bnao (estamos|estou|temos|aceitamos|recebemos|conseguimos)\b[^.!?\n]*\b(encomendas?|vagas?|aceitando|recebendo|dia)\b/.test(plain(reply));

export function closedDayNotice(day: DayStatus) {
  return `[Sistema] Este cliente NÃO tem encomenda: nada foi pago, então nada foi confirmado. O dia que ele queria, ${day.label}, não aceita mais encomenda (${day.reason}). Diga isso agora, com carinho: encomendas encerradas para esse dia e nenhuma encomenda dele aqui, porque ela só é confirmada com o pagamento. Não peça quantidade, sabor, horário nem pagamento para esse dia. Ofereça os próximos dias abertos.`;
}

/** Resposta do código quando o modelo insiste em seguir com um dia encerrado. */
export function closedDayReply(day: DayStatus, info: StoreInfo, now: Date) {
  const next = describeOpenDays(nextOpenDays(info, now, undefined, 3));
  return [
    `As encomendas para ${day.label} já estão encerradas. 😔`,
    "Também não encontrei nenhuma encomenda confirmada sua por aqui: ela só é confirmada depois do *pagamento*. Se você já pagou, me manda o comprovante que eu chamo a Vizinha.",
    next.length ? `Próximos dias com vaga:\n${next.map((entry) => `• ${entry}`).join("\n")}` : "No momento não temos outros dias abertos para encomenda.",
  ].join("\n\n");
}

export const NOT_BOOKED_REPLY = "Sua encomenda ainda não está confirmada: isso só acontece depois do *pagamento*. Me diz o que falta e eu te mando o resumo para pagar. 😊";
