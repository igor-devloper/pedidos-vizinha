// Agenda da loja: a ÚNICA função que decide se um dia abre é `dayStatus`. A data especial do painel vale
// antes do dia da semana, sempre. Prompt, ferramentas, avisos e a conferência da resposta usam a mesma conta.
// Caso real (24/12): sem o horário, a ferramenta olhava só a semana e dizia "aberto das 10h às 18h"; com o
// horário, o site dizia "fechado". O mesmo cliente ouviu as duas coisas.

import { addDays, describeLocalDate, localParts, toInstant, weekdayOf, type LocalDate } from "./dates.js";
import { stripAccents } from "./name-matching.js";
import type { StoreInfo } from "./site-api.js";

export type DayStatus = {
  date: LocalDate;
  /** "quinta-feira, 24/12/2026 (hoje)" */
  label: string;
  /** Dá para encomendar para esse dia? */
  open: boolean;
  /** Fechado o dia todo (diferente de "hoje já passou do horário"). */
  closedAllDay: boolean;
  openHour: number | null;
  closeHour: number | null;
  /** Por que não dá, em palavras para o cliente. */
  reason: string | null;
  /** Primeiro horário ainda possível nesse dia ("10h", "16:40"). */
  from: string | null;
  to: string | null;
};

const pad = (value: number) => String(value).padStart(2, "0");
const keyOf = ({ year, month, day }: LocalDate) => `${year}-${pad(month)}-${pad(day)}`;
const sameDay = (a: LocalDate, b: LocalDate) => keyOf(a) === keyOf(b);
const clock = (hour: number, minute: number) => (minute ? `${pad(hour)}:${pad(minute)}` : `${hour}h`);

export function todayOf(now: Date): LocalDate {
  const { year, month, day } = localParts(now);
  return { year, month, day };
}

/** O site manda as datas especiais dia a dia? (Uma versão antiga do site manda só as frases.) */
export function hasCalendar(info: StoreInfo) {
  return Array.isArray(info.specialDays) || !info.specialDates?.length;
}

export function dayStatus(info: StoreInfo, date: LocalDate, now: Date): DayStatus {
  const today = todayOf(now);
  const isToday = sameDay(date, today);
  const relative = isToday ? " (hoje)" : sameDay(date, addDays(today, 1)) ? " (amanhã)" : "";
  const special = info.specialDays?.find((entry) => entry.date === keyOf(date));
  const day = special ?? info.weekly.find((entry) => entry.weekday === weekdayOf(date));
  const base = { date, label: `${describeLocalDate(date)}${relative}`, from: null, to: null };

  if (!day?.open || day.openHour === null || day.closeHour === null) {
    return {
      ...base, open: false, closedAllDay: true, openHour: null, closeHour: null,
      // "Encomendas encerradas" não é loja fechada: quem já pagou recebe normalmente nesse dia.
      reason: !special
        ? "não abrimos nesse dia da semana"
        : `${/encerrad/i.test(special.note ?? "") ? "as encomendas estão encerradas" : "estaremos fechados"}${special.note ? ` (${special.note})` : ""}`,
    };
  }

  const hours = { openHour: day.openHour, closeHour: day.closeHour };
  if (keyOf(date) < keyOf(today)) {
    return { ...base, ...hours, open: false, closedAllDay: true, reason: "esse dia já passou" };
  }
  if (isToday && info.closedByOwner) {
    return { ...base, ...hours, open: false, closedAllDay: true, reason: "não estamos recebendo encomendas para hoje" };
  }

  const slotMs = Math.max(1, info.slotMinutes || 10) * 60_000;
  const earliest = Math.ceil((now.getTime() + info.minimumLeadHours * 3_600_000) / slotMs) * slotMs;
  const opens = toInstant(date, { hour: day.openHour, minute: 0 }).getTime();
  const closes = toInstant(date, { hour: day.closeHour, minute: 0 }).getTime();
  if (earliest > closes) {
    return {
      ...base, ...hours, open: false, closedAllDay: false,
      reason: isToday && now.getTime() >= closes
        ? "já encerramos o atendimento de hoje"
        : `precisamos de pelo menos ${info.minimumLeadHours}h de antecedência`,
    };
  }
  const start = localParts(new Date(Math.max(opens, earliest)));
  return { ...base, ...hours, open: true, closedAllDay: false, reason: null, from: clock(start.hour, start.minute), to: `${day.closeHour}h` };
}

/** Frase pronta com a situação de um dia. */
export function describeDay(status: DayStatus) {
  return status.open
    ? `${status.label}: ABERTO, aceita pedido das ${status.from} às ${status.to}`
    : `${status.label}: NÃO aceita pedido, ${status.reason}`;
}

/** Próximos dias em que dá para encomendar, depois de `after` (ou a partir de hoje). */
export function nextOpenDays(info: StoreInfo, now: Date, after?: LocalDate, count = 3) {
  const days: DayStatus[] = [];
  const today = todayOf(now);
  const start = after && keyOf(after) >= keyOf(today) ? addDays(after, 1) : today;
  for (let offset = 0; offset <= 45 && days.length < count; offset += 1) {
    const status = dayStatus(info, addDays(start, offset), now);
    if (status.open) days.push(status);
  }
  return days;
}

export const describeOpenDays = (days: DayStatus[]) => days.map((day) => `${day.label}, das ${day.from} às ${day.to}`);

const HOLIDAYS: Record<string, string> = {
  "12-24": "véspera de Natal", "12-25": "Natal", "12-31": "véspera de Ano Novo", "01-01": "Ano Novo",
};

/** Os próximos dias, um por linha, para o prompt e para ver_horarios. Inclui datas especiais mais distantes. */
export function calendarLines(info: StoreInfo, now: Date, days = 14) {
  if (!hasCalendar(info)) {
    return [...(info.specialDates ?? []), `Próximos dias com vaga: ${info.nextOpenDays.join("; ")}`];
  }
  const today = todayOf(now);
  const line = (date: LocalDate) => {
    const holiday = HOLIDAYS[keyOf(date).slice(5)];
    return `${describeDay(dayStatus(info, date, now))}${holiday ? ` [${holiday}]` : ""}`;
  };
  const lines = Array.from({ length: days }, (_, offset) => line(addDays(today, offset)));
  const horizon = keyOf(addDays(today, days - 1));
  const later = (info.specialDays ?? []).filter((entry) => entry.date > horizon).slice(0, 15);
  return [
    ...lines,
    ...later.map((entry) => {
      const [year, month, day] = entry.date.split("-").map(Number);
      return line({ year, month, day });
    }),
  ];
}

// --- Datas citadas em um texto ---------------------------------------------------------------------------------------

const MONTHS = ["janeiro", "fevereiro", "marco", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
const WEEKDAY_WORDS = ["domingo", "segunda", "terca", "quarta", "quinta", "sexta", "sabado"];

const plain = (text: string) => stripAccents(text).toLowerCase();

function isRealDate({ year, month, day }: LocalDate) {
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

function nextDayMonth(day: number, month: number, today: LocalDate): LocalDate | null {
  for (const year of [today.year, today.year + 1]) {
    const date = { year, month, day };
    if (isRealDate(date) && keyOf(date) >= keyOf(today)) return date;
  }
  return null;
}

function nextDayOfMonth(day: number, today: LocalDate): LocalDate | null {
  for (let offset = 0; offset < 3; offset += 1) {
    const month = ((today.month - 1 + offset) % 12) + 1;
    const date = { year: today.year + (today.month + offset > 12 ? 1 : 0), month, day };
    if (isRealDate(date) && keyOf(date) >= keyOf(today)) return date;
  }
  return null;
}

/**
 * Grupos de datas citadas ("dia 24", "24/12", "amanhã", "Natal"...). "Natal" e "Ano Novo" valem pela véspera
 * e pelo dia, por isso cada grupo pode ter duas datas.
 */
export function mentionedDates(text: string, now: Date, options: { weekdays?: boolean } = {}): LocalDate[][] {
  const today = todayOf(now);
  let rest = plain(text);
  const groups: LocalDate[][] = [];
  const add = (dates: Array<LocalDate | null>) => {
    const found = dates.filter((date): date is LocalDate => date !== null);
    const id = found.map(keyOf).join();
    if (found.length && !groups.some((group) => group.map(keyOf).join() === id)) groups.push(found);
  };
  // Cada trecho reconhecido sai do texto, para "dia 24/12" não contar duas vezes.
  const take = (pattern: RegExp, handle: (match: string[]) => void) => {
    rest = rest.replace(pattern, (...match) => {
      handle(match as string[]);
      return " ";
    });
  };

  take(/(?<![\d/])(\d{1,2})\s*\/\s*(\d{1,2})(?:\s*\/\s*\d{2,4})?(?![\d/])/g, ([whole, day, month]) => {
    if (whole.replace(/\s/g, "") !== "1/2") add([nextDayMonth(Number(day), Number(month), today)]); // "1/2 cento"
  });
  take(new RegExp(`\\b(\\d{1,2})\\s+de\\s+(${MONTHS.join("|")})\\b`, "g"), ([, day, month]) =>
    add([nextDayMonth(Number(day), MONTHS.indexOf(month) + 1, today)]));
  take(/\bdias?\s+(\d{1,2})\b(?!\s*(?:h|:|\d))/g, ([, day]) => add([nextDayOfMonth(Number(day), today)]));
  take(/\bdepois de amanha\b/g, () => add([addDays(today, 2)]));
  take(/\bamanha\b/g, () => add([addDays(today, 1)]));
  take(/\bhoje\b/g, () => add([today]));
  take(/\b(vespera de natal|natal)\b/g, () => {
    // No próprio dia 25 "Natal" é hoje; a véspera já passou.
    const eve = today.month === 12 && today.day === 25 ? null : nextDayMonth(24, 12, today);
    add([eve, nextDayMonth(25, 12, today)]);
  });
  take(/\b(vespera de ano novo|ano novo|reveillon|virada do ano)\b/g, () => {
    const eve = today.month === 1 && today.day === 1 ? null : nextDayMonth(31, 12, today);
    add([eve, eve ? { year: eve.year + 1, month: 1, day: 1 } : today]);
  });
  if (options.weekdays) {
    take(new RegExp(`\\b(${WEEKDAY_WORDS.join("|")})\\b(?!\\s+(?:metade|parte|via|vez))`, "g"), ([, word]) => {
      const offset = (WEEKDAY_WORDS.indexOf(word) - weekdayOf(today) + 7) % 7;
      add([addDays(today, offset)]);
    });
  }
  return groups;
}

/** Aviso ao modelo com a situação oficial dos dias que o cliente acabou de citar. Null se não citou nenhum. */
export function calendarNotice(message: string, info: StoreInfo, now: Date) {
  if (!hasCalendar(info)) return null;
  const dates = mentionedDates(message, now, { weekdays: true }).flat();
  const unique = dates.filter((date, index) => dates.findIndex((other) => sameDay(other, date)) === index).slice(0, 6);
  if (!unique.length) return null;
  const statuses = unique.map((date) => dayStatus(info, date, now));
  const lines = statuses.map((status) => `- ${describeDay(status)}`);
  if (statuses.some((status) => !status.open)) {
    lines.push(`- Próximos dias com vaga: ${describeOpenDays(nextOpenDays(info, now)).join("; ")}`);
  }
  return `[Sistema] Agenda oficial AGORA para o que o cliente citou (vale mais que qualquer coisa dita antes nesta conversa):\n${lines.join("\n")}`;
}

// --- Conferência da resposta antes de enviar -------------------------------------------------------------------------

const SAYS_CLOSED = /\bfechad[oa]s?\b|\bencerrad[oa]s?\b|\bencerraram\b|\bnao (abrimos|abriremos|abre|vamos abrir|atendemos|atenderemos|funcionamos|funcionaremos|estaremos abertos|estamos abertos)\b|\bnao (temos|teremos|tem|ha) (mais )?(vagas?|horarios?|atendimento|disponibilidade|agenda)\b/;
const SAYS_NEGATIVE = /\b(nao|nenhum|nenhuma|sem|infelizmente|nem)\b/;
const SAYS_HOURS = /\b(abert[oa]s?|abrimos|abriremos|funcionamos|funcionaremos|funcionando|atendemos|atendendo)\b|\bdas \d{1,2}(h|:)/;
const SAYS_AVAILABLE = /\b(conseguimos|consigo|da sim|temos (vagas?|horarios?|disponibilidade)|disponive(l|is)|aceitamos|aceitando|pegando encomendas?|qual (o )?(melhor )?horario|que horas)\b/;
// "Me confirma o horário da retirada para amanhã, dia 31", com o dia 31 encerrado.
const SAYS_BOOKING = /\b(retirada|retirar|entrega|entregar|buscar|horario|anotad[oa]|agendad[oa]|reservad[oa]|garantid[oa])\b/;
const HAS_TIME = /\b\d{1,2}\s*(h|hs|horas|:\d{2})\b/;

export type Contradiction = { sentence: string; statuses: DayStatus[] };

/**
 * Partes da resposta que dizem que um dia abre quando está fechado, ou o contrário.
 * `bookedDays` ("2026-12-31"): dias em que o cliente já tem pedido, que valem mesmo com as encomendas encerradas.
 */
export function findCalendarContradictions(reply: string, info: StoreInfo, now: Date, bookedDays: string[] = []): Contradiction[] {
  if (!hasCalendar(info)) return [];
  const found: Contradiction[] = [];

  const check = (sentence: string) => {
    const text = plain(sentence);
    const closed = SAYS_CLOSED.test(text);
    const negative = closed || SAYS_NEGATIVE.test(text);
    for (const group of mentionedDates(sentence, now)) {
      if (group.some((date) => bookedDays.includes(keyOf(date)))) continue;
      const statuses = group.map((date) => dayStatus(info, date, now));
      const saysOpenWrongly = !negative && (
        (SAYS_AVAILABLE.test(text) && statuses.every((status) => !status.open))
        || (SAYS_BOOKING.test(text) && !/\bvizinha\b/.test(text) && statuses.every((status) => !status.open))
        || (SAYS_HOURS.test(text) && statuses.every((status) => status.closedAllDay)));
      const saysClosedWrongly = closed && !HAS_TIME.test(text) && statuses.every((status) => status.open);
      if (saysOpenWrongly || saysClosedWrongly) found.push({ sentence: sentence.trim(), statuses });
    }
  };

  for (const part of reply.split(/[.!?;\n]+|,?\s+\b(?:mas|por[eé]m)\b/i)) {
    if (!part?.trim()) continue;
    // Mais de uma data na mesma frase: cada pedaço fala da sua.
    if (mentionedDates(part, now).length > 1) part.split(/,|\s+e\s+/).forEach(check);
    else check(part);
  }

  // "O Natal já passou", dito no dia 23/12.
  const today = todayOf(now);
  const past = plain(reply).match(/\bnatal ja passou\b/);
  if (past && today.month === 12 && today.day <= 25) {
    found.push({ sentence: past[0], statuses: mentionedDates("natal", now).flat().map((date) => dayStatus(info, date, now)) });
  }
  return found;
}

export function contradictionNotice(contradictions: Contradiction[], info: StoreInfo, now: Date) {
  const facts = [...new Set(contradictions.flatMap((item) => item.statuses.map(describeDay)))];
  return [
    `[Aviso do sistema] Sua resposta contradiz a agenda da loja (${contradictions.map((item) => `"${item.sentence}"`).join("; ")}).`,
    `Agenda oficial: ${facts.join(". ")}.`,
    `Próximos dias com vaga: ${describeOpenDays(nextOpenDays(info, now)).join("; ")}.`,
    "Reescreva a resposta seguindo exatamente essa agenda.",
  ].join(" ");
}

const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** Resposta escrita pelo código quando o modelo insiste em contrariar a agenda. */
export function calendarReply(statuses: DayStatus[], info: StoreInfo, now: Date) {
  const unique = statuses.filter((status, index) => statuses.findIndex((other) => other.label === status.label) === index);
  const lines = unique.map((status) => status.open
    ? `${capitalize(status.label)}: atendemos sim, das ${status.from} às ${status.to}.`
    : `${capitalize(status.label)}: ${status.reason}.`);
  if (unique.some((status) => status.open)) return `${lines.join("\n")}\n\nQual horário fica bom para você? 😊`;
  const next = describeOpenDays(nextOpenDays(info, now));
  return `${lines.join("\n")}\n\nTenho vaga nestes dias:\n${next.map((day) => `• ${capitalize(day)}`).join("\n")}\n\nAlgum fica bom para você? 😊`;
}
