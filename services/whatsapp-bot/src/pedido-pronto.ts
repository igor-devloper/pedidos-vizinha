// Lembrete do pedido pronto: 15 minutos depois do aviso "está pronto", para quem ainda não respondeu nem buscou.

import { localParts } from "./agent/dates.js";

export type ReadyOrder = {
  id: string;
  code: string;
  customerName: string | null;
  customerPhone: string;
  fulfillmentType: string;
  /** Relógio da loja gravado como UTC. */
  scheduledAt: Date | null;
  notifiedAt: Date;
  /** Segunda metade ainda não paga; null se não falta nada. */
  balance: { amount: number; url: string } | null;
};

export const READY_REMINDER_MINUTES = 15;
/** Passou disso (bot fora do ar), o lembrete perdeu o sentido. */
export const READY_REMINDER_MAX_MINUTES = 60;
const DAY_START_HOUR = 8;
const DAY_END_HOUR = 21;

const money = (value: number) => value.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

export function readyReminderText(order: ReadyOrder, pickupAddress: string, now: Date): string | null {
  const minutes = (now.getTime() - order.notifiedAt.getTime()) / 60_000;
  if (minutes < READY_REMINDER_MINUTES || minutes > READY_REMINDER_MAX_MINUTES) return null;
  const today = localParts(now);
  if (today.hour < DAY_START_HOUR || today.hour >= DAY_END_HOUR) return null;

  const delivery = order.fulfillmentType === "DELIVERY";
  // Na entrega o cliente só espera: sem valor em aberto não há o que lembrar.
  if (delivery && !order.balance) return null;
  if (order.scheduledAt) {
    const day = Date.UTC(order.scheduledAt.getUTCFullYear(), order.scheduledAt.getUTCMonth(), order.scheduledAt.getUTCDate());
    // Ficou pronto na véspera: não chama o cliente hoje.
    if (day > Date.UTC(today.year, today.month - 1, today.day)) return null;
  }

  const name = order.customerName?.trim().split(/\s+/)[0];
  const hello = name ? `Oi, ${name}! 😊` : "Oi! 😊";
  const balance = order.balance
    ? `💰 Falta só o restante de *${money(order.balance.amount)}*. É rapidinho por aqui:\n${order.balance.url}`
    : null;
  if (delivery) {
    return [`${hello} Seu pedido *#${order.code}* já está prontinho para a entrega! 🛵`, balance, "Se já pagou, pode desconsiderar. 💜"].join("\n\n");
  }
  const time = order.scheduledAt?.toISOString().slice(11, 16);
  return [
    `${hello} Passando para lembrar que seu pedido *#${order.code}* já está prontinho, esperando você! 💜`,
    [`📍 ${pickupAddress}`, time ? `🕒 Combinado para *${time}*` : null].filter(Boolean).join("\n"),
    balance,
    "Se já buscou, pode desconsiderar. Bom apetite! 😋",
  ].filter(Boolean).join("\n\n");
}
