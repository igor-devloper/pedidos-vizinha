import { MetodoPagamento, type PedidoStatus } from "@prisma/client";

function parseFee(value: string | undefined, fallback: number) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export type WeekdayIndex = 0 | 1 | 2 | 3 | 4 | 5 | 6;
export type BusinessDaySchedule = {
  isOpen: boolean;
  openHour: number;
  closeHour: number;
};
export type BusinessScheduleByWeekday = Record<WeekdayIndex, BusinessDaySchedule>;

/** Exceção para uma data específica (feriado, dia extra, horário diferente). Vale no lugar do dia da semana. */
export type DateOverride = BusinessDaySchedule & { note?: string };
export type OperationSchedule = BusinessScheduleByWeekday & {
  /** Chave "AAAA-MM-DD" no fuso da loja. */
  overrides?: Record<string, DateOverride>;
};

export const DATE_KEY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export const DEFAULT_OPERATION_SCHEDULE: BusinessScheduleByWeekday = {
  0: { isOpen: true, openHour: 9, closeHour: 13 },
  1: { isOpen: false, openHour: 10, closeHour: 17 },
  2: { isOpen: true, openHour: 10, closeHour: 17 },
  3: { isOpen: true, openHour: 10, closeHour: 17 },
  4: { isOpen: true, openHour: 10, closeHour: 17 },
  5: { isOpen: true, openHour: 10, closeHour: 17 },
  6: { isOpen: true, openHour: 10, closeHour: 17 },
};

const WEEKDAY_KEYS = ["0", "1", "2", "3", "4", "5", "6"] as const;

function normalizeHour(value: unknown, fallback: number) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) {
    return fallback;
  }

  return Math.min(23, Math.max(0, Math.round(parsed)));
}

function normalizeOverrides(raw: unknown): Record<string, DateOverride> | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const result: Record<string, DateOverride> = {};

  for (const [dateKey, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!DATE_KEY_PATTERN.test(dateKey) || !value || typeof value !== "object") continue;
    const entry = value as Record<string, unknown>;
    const openHour = normalizeHour(entry.openHour, 10);
    const closeHour = Math.max(openHour, normalizeHour(entry.closeHour, 17));
    const note = typeof entry.note === "string" ? entry.note.trim().slice(0, 80) : "";
    result[dateKey] = {
      isOpen: typeof entry.isOpen === "boolean" ? entry.isOpen : false,
      openHour,
      closeHour,
      ...(note ? { note } : {}),
    };
  }

  return Object.keys(result).length ? result : undefined;
}

export function normalizeOperationSchedule(input: unknown): OperationSchedule {
  const raw = input && typeof input === "object" ? (input as Record<string, unknown>) : {};

  const schedule = WEEKDAY_KEYS.reduce((schedule, key) => {
    const weekday = Number(key) as WeekdayIndex;
    const fallback = DEFAULT_OPERATION_SCHEDULE[weekday];
    const rawDay = raw[key] && typeof raw[key] === "object" ? (raw[key] as Record<string, unknown>) : {};
    const openHour = normalizeHour(rawDay.openHour, fallback.openHour);
    const closeHour = Math.max(openHour, normalizeHour(rawDay.closeHour, fallback.closeHour));

    schedule[weekday] = {
      isOpen: typeof rawDay.isOpen === "boolean" ? rawDay.isOpen : fallback.isOpen,
      openHour,
      closeHour,
    };

    return schedule;
  }, {} as OperationSchedule);

  const overrides = normalizeOverrides(raw.overrides);
  if (overrides) schedule.overrides = overrides;

  return schedule;
}

export const MAX_OVERRIDE_RANGE_DAYS = 60;

function addDaysToDateKey(dateKey: string, days: number) {
  const [year, month, day] = dateKey.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}

/** Todas as datas de "de" até "até", inclusive. Vazio se o intervalo for inválido ou passar de 60 dias. */
export function expandDateRange(from: string, to: string, maxDays = MAX_OVERRIDE_RANGE_DAYS) {
  if (!DATE_KEY_PATTERN.test(from) || !DATE_KEY_PATTERN.test(to) || to < from) return [];
  const keys: string[] = [];
  for (let key = from; key <= to; key = addDaysToDateKey(key, 1)) {
    keys.push(key);
    if (keys.length > maxDays) return [];
  }
  return keys;
}

export type OverrideGroup = { from: string; to: string; entry: DateOverride; dateKeys: string[] };

/** Junta dias seguidos com a mesma regra em um intervalo só (de 24/12 a 26/12). */
export function groupOverrideRanges(entries: Array<[string, DateOverride]>): OverrideGroup[] {
  const sorted = [...entries].sort(([a], [b]) => a.localeCompare(b));
  const groups: OverrideGroup[] = [];
  for (const [dateKey, entry] of sorted) {
    const last = groups[groups.length - 1];
    const same =
      last &&
      addDaysToDateKey(last.to, 1) === dateKey &&
      last.entry.isOpen === entry.isOpen &&
      last.entry.openHour === entry.openHour &&
      last.entry.closeHour === entry.closeHour &&
      (last.entry.note ?? "") === (entry.note ?? "");
    if (same) {
      last.to = dateKey;
      last.dateKeys.push(dateKey);
    } else {
      groups.push({ from: dateKey, to: dateKey, entry, dateKeys: [dateKey] });
    }
  }
  return groups;
}

/** Tira as exceções de datas que já passaram (a lista do painel não cresce para sempre). */
export function pruneOverrides(schedule: OperationSchedule, todayKey: string): OperationSchedule {
  if (!schedule.overrides) return schedule;
  const kept = Object.fromEntries(Object.entries(schedule.overrides).filter(([dateKey]) => dateKey >= todayKey));
  const { overrides: _discarded, ...weekdays } = schedule;
  void _discarded;
  return Object.keys(kept).length ? { ...weekdays, overrides: kept } : weekdays;
}

export function getScheduleForWeekday(
  schedule: BusinessScheduleByWeekday,
  weekday: number,
) {
  const day = schedule[weekday as WeekdayIndex];
  return day?.isOpen ? { openHour: day.openHour, closeHour: day.closeHour } : null;
}

/** Exceção cadastrada para a data (ou undefined). */
export function getDateOverride(schedule: BusinessScheduleByWeekday, dateKey: string) {
  return (schedule as OperationSchedule).overrides?.[dateKey];
}

/**
 * Horário de uma data: a exceção da data vale no lugar do dia da semana.
 * Devolve null quando a loja não atende nesse dia.
 */
export function getScheduleForDate(schedule: BusinessScheduleByWeekday, dateKey: string, weekday: number) {
  const override = getDateOverride(schedule, dateKey);
  if (override) return override.isOpen ? { openHour: override.openHour, closeHour: override.closeHour } : null;
  return getScheduleForWeekday(schedule, weekday);
}

export const BUSINESS_RULES = {
  minimumLeadHours: 2,
  scheduleByWeekday: DEFAULT_OPERATION_SCHEDULE,
  slotMinutes: 10,
  toleranceMinutes: 15,
} as const;

export const BUSINESS_INFO = {
  name: process.env.BUSINESS_NAME?.trim() || "Vizinha Salgateria",
  // O domínio antigo (.site) saiu do ar: se a variável ainda apontar para ele, usa o novo.
  appUrl: (process.env.APP_URL?.trim() || "http://localhost:3000").replace(
    /^https?:\/\/(www\.)?vizinhasalgateria\.(site|com\.br)/i,
    "https://www.vizinhasalgateria.com.br",
  ),
  supportPhone: process.env.BUSINESS_WHATSAPP?.trim() || "(83) 99376-0485",
  ownerPhone:
    process.env.VIZINHA_OWNER_PHONE?.trim() ||
    process.env.OWNER_APPROVAL_NUMBER?.trim() ||
    process.env.BUSINESS_WHATSAPP?.trim() ||
    "558387137721",
} as const;

export type SupportedPaymentMethod = {
  id: MetodoPagamento;
  label: string;
  description: string;
  paymentTypeId: "bank_transfer" | "credit_card" | "debit_card" | "ticket";
  defaultMethodId?: string;
  feePercent: number;
};

export const SUPPORTED_PAYMENT_METHODS: SupportedPaymentMethod[] = [
  {
    id: MetodoPagamento.PIX,
    label: "Pix",
    description: "Confirmação rápida do pagamento.",
    paymentTypeId: "bank_transfer",
    defaultMethodId: "pix",
    feePercent: parseFee(process.env.MP_FEE_PIX, 0.99),
  },
  {
    id: MetodoPagamento.CARTAO_CREDITO,
    label: "Cartão de crédito",
    description: "Pagamento online com aprovação prática.",
    paymentTypeId: "credit_card",
    feePercent: parseFee(process.env.MP_FEE_CREDIT, 4.99),
  },
  {
    id: MetodoPagamento.CARTAO_DEBITO,
    label: "Cartão de débito",
    description: "Pagamento à vista no site.",
    paymentTypeId: "debit_card",
    feePercent: parseFee(process.env.MP_FEE_DEBIT, 2.99),
  },
  {
    id: MetodoPagamento.BOLETO,
    label: "Boleto",
    description: "Compensação sujeita ao prazo do boleto.",
    paymentTypeId: "ticket",
    feePercent: parseFee(process.env.MP_FEE_BOLETO, 3.49),
  },
];

export const PEDIDO_STATUS_META: Record<
  PedidoStatus | "PRONTO",
  { label: string; tone: string }
> = {
  PENDENTE_PAGAMENTO: {
    label: "Pendente",
    tone: "border-amber-200 bg-amber-50 text-amber-800",
  },
  PAGO: {
    label: "Pago",
    tone: "border-emerald-200 bg-emerald-50 text-emerald-800",
  },
  EM_PREPARO: {
    label: "Em preparo",
    tone: "border-sky-200 bg-sky-50 text-sky-800",
  },
  PRONTO: {
    label: "Pronto",
    tone: "border-fuchsia-200 bg-fuchsia-50 text-fuchsia-800",
  },
  ENTREGUE: {
    label: "Entregue",
    tone: "border-violet-200 bg-violet-50 text-violet-800",
  },
  CANCELADO: {
    label: "Cancelado",
    tone: "border-rose-200 bg-rose-50 text-rose-800",
  },
};
