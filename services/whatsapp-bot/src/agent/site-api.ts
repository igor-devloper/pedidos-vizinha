import { config } from "../config.js";
import { requestPaymentChange, requestWhatsappOrder, type OrderResponse } from "../internal-order-client.js";

// Cliente das rotas internas do site: horários, validação de data/hora, resumo e criação do pedido.
// As regras de negócio moram no site; o bot só pergunta.

export type StoreInfo = {
  now: string;
  openNow: boolean;
  closedByOwner: boolean;
  todayHours: string;
  weeklyHours: string[];
  /** Datas com horário diferente (ou fechadas) cadastradas no painel. */
  specialDates?: string[];
  /** As mesmas datas, dia a dia (AAAA-MM-DD). Ausente em versões antigas do site. */
  specialDays?: Array<{ date: string; open: boolean; openHour: number | null; closeHour: number | null; note: string | null }>;
  minimumLeadHours: number;
  slotMinutes: number;
  earliestOrderTime: string | null;
  nextOpenDays: string[];
  acceptsOrdersForFutureDates: boolean;
  allowMultipleOrdersPerSlot: boolean;
  weekly: Array<{ weekday: number; name: string; open: boolean; openHour: number | null; closeHour: number | null; text: string }>;
  /** Controle de estoque ligado no painel. `livres` usa a chave sem acento e em minúsculas. */
  estoque?: { esgotados: string[]; livres: Record<string, number> } | null;
  deliveryArea?: string;
  deliveryFees: Array<{ area: string; fee: number; neighborhoods: string[] }>;
};

export type ScheduleResult = {
  ok: boolean;
  reason?: string;
  suggestions?: string[];
  minimumLeadHours?: number;
};

export type OrderRequestResult = Awaited<ReturnType<typeof requestWhatsappOrder>>;

export type SiteApi = {
  /** `fresh` ignora o cache: use quando o estoque precisa ser o deste instante. */
  storeInfo(fresh?: boolean): Promise<StoreInfo>;
  checkSchedule(scheduledAtIso: string, productIds: string[]): Promise<ScheduleResult>;
  requestOrder(draftId: string, preview: boolean): Promise<OrderRequestResult>;
  changePayment(draftId: string, method: string): Promise<OrderRequestResult>;
};

async function internalFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  let lastStatus = 0;
  for (const key of config.internalOrderApiKeys) {
    const response = await fetch(`${config.appUrl}${path}`, {
      ...init,
      headers: { "content-type": "application/json", authorization: `Bearer ${key}`, ...init.headers },
      signal: init.signal ?? AbortSignal.timeout(20_000),
    });
    lastStatus = response.status;
    if (response.status === 401) continue;
    if (!response.ok) throw new Error(`Site respondeu ${response.status} em ${path}`);
    return (await response.json()) as T;
  }
  throw new Error(`Site recusou a chave interna (${lastStatus}) em ${path}`);
}

/** O site decide se há Pix da provisão para enviar ou conferir; o bot só dá o empurrão, porque está sempre ligado. */
export const tocarProvisao = () => internalFetch<{ ok: boolean }>("/api/internal/provisao", { method: "POST", signal: AbortSignal.timeout(55_000) });

let storeInfoCache: { at: number; value: StoreInfo } | null = null;

export function createSiteApi(): SiteApi {
  return {
    async storeInfo(fresh = false) {
      // Cache curto: o cliente costuma perguntar horário várias vezes seguidas.
      if (!fresh && storeInfoCache && Date.now() - storeInfoCache.at < 30_000) return storeInfoCache.value;
      const value = await internalFetch<StoreInfo>("/api/internal/store-info");
      storeInfoCache = { at: Date.now(), value };
      return value;
    },
    checkSchedule(scheduledAtIso, productIds) {
      return internalFetch<ScheduleResult>("/api/internal/whatsapp-schedule", {
        method: "POST",
        body: JSON.stringify({ scheduledAt: scheduledAtIso, productIds }),
      });
    },
    requestOrder(draftId, preview) {
      return requestWhatsappOrder(config.appUrl, config.internalOrderApiKeys, draftId, preview);
    },
    changePayment(draftId, method) {
      return requestPaymentChange(config.appUrl, config.internalOrderApiKeys, draftId, method);
    },
  };
}

export type { OrderResponse };
