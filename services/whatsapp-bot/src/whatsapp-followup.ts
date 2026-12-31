import { enviarProximoAviso } from "./aviso-vagas-fila.js";
import { applyStock, type AgentProduct } from "./agent/cart.js";
import { createSiteApi, tocarProvisao } from "./agent/site-api.js";
import { config } from "./config.js";
import { logMessage } from "./conversation-repository.js";
import { instanceManager } from "./instance-manager.js";
import { logger } from "./logger.js";
import { claimReminder, hasNewerCustomerMessage, listIdleConversations, releaseReminder } from "./order-reminder-repository.js";
import { decideReminder, decideStockNotice } from "./order-reminders.js";
import { readyReminderText } from "./pedido-pronto.js";
import { listReadyOrders } from "./pedido-pronto-repository.js";
import { listActiveProducts } from "./product-repository.js";
import { claimDueWhatsappOffers, patchDraft } from "./whatsapp-draft-repository.js";

const OFFER = "Oi 😊 Vi que o pedido ainda não apareceu por aqui. Se você teve dificuldade no site, não tem problema: eu posso montar sua encomenda por aqui mesmo. Quer fazer pelo WhatsApp?";

export async function processDueWhatsappOffers() {
  const drafts = await claimDueWhatsappOffers();
  for (const draft of drafts) {
    try {
      await instanceManager.sendText(draft.instanceId, draft.remoteJid, OFFER);
      await patchDraft(draft.id, { stage: "AWAITING_WHATSAPP_CHOICE", lastBotMessageAt: new Date() });
    } catch (error) {
      logger.error({ error, draftId: draft.id }, "Failed to send persisted WhatsApp offer");
      await patchDraft(draft.id, { whatsappOfferSentAt: null });
    }
  }
}

const site = createSiteApi();
/** Antes disso o cliente ainda está digitando. */
const STOCK_NOTICE_AFTER_MINUTES = 1;

/**
 * Lembra quem parou no meio do pedido ou ainda não pagou, e avisa na hora quem viu o resumo e perdeu o salgado
 * para outro cliente. `send` é trocável para testar sem WhatsApp.
 */
export async function processOrderReminders(
  send: (instanceId: string, remoteJid: string, text: string) => Promise<unknown> = (instanceId, remoteJid, text) =>
    instanceManager.sendText(instanceId, remoteJid, text),
  now = new Date(),
) {
  const conversations = await listIdleConversations(STOCK_NOTICE_AFTER_MINUTES, (orderId) => `${config.appUrl}/checkout/order/${encodeURIComponent(orderId)}`);
  if (conversations.length === 0) return 0;
  // Sem a agenda do site não manda nada: um lembrete com data errada é pior que nenhum.
  const [info, catalog] = await Promise.all([site.storeInfo(true), listActiveProducts() as Promise<AgentProduct[]>]);
  const products = applyStock(catalog, info.estoque);

  let count = 0;
  for (const conversation of conversations) {
    const { draft, instanceId, remoteJid } = conversation;
    const reminder = decideStockNotice(conversation, products, now) ?? decideReminder(conversation, products, info, now);
    if (!reminder) continue;
    const lastIn = conversation.messages.filter((message) => message.kind === "in").at(-1)!.createdAt;
    if (await hasNewerCustomerMessage(draft.id, lastIn)) continue;
    if (!(await claimReminder(draft.id, reminder))) continue;

    let delivered = false;
    try {
      for (const text of reminder.texts) {
        await send(instanceId, remoteJid, text);
        delivered = true;
      }
      // O resumo antigo não vale mais: um "sim" agora precisa de resumo novo.
      if (reminder.kind === "estoque") await patchDraft(draft.id, { stage: "COLLECTING", summarySentAt: null });
      if (reminder.clearSchedule) await patchDraft(draft.id, { scheduledAt: null, stage: "COLLECTING", summarySentAt: null });
      await logMessage(instanceId, remoteJid, "event", reminder.kind === "estoque" ? "Aviso de estoque enviado" : `Lembrete ${reminder.step} enviado (${reminder.kind})`);
      count += 1;
    } catch (error) {
      logger.error({ error, draftId: draft.id }, "Failed to send an order reminder");
      // Nada saiu (WhatsApp desconectado): solta para tentar de novo depois.
      if (!delivered) await releaseReminder(draft.id, reminder);
    }
  }
  return count;
}

/** Pedido pronto há 15 minutos e o cliente não respondeu: lembra uma vez. `send` é trocável para testar. */
export async function processReadyReminders(send: (number: string, text: string) => Promise<unknown>, now = new Date()) {
  const orders = await listReadyOrders((orderId) => `${config.appUrl}/checkout/saldo/${encodeURIComponent(orderId)}`, now);
  const address = [config.pickupAddress, config.pickupReference].filter(Boolean).join(" — ");
  let count = 0;
  for (const order of orders) {
    const text = readyReminderText(order, address, now);
    if (!text) continue;
    const reminder = { kind: "pronto" as const, step: 1 as const, anchor: order.notifiedAt.toISOString() };
    if (!(await claimReminder(`pedido:${order.id}`, reminder))) continue;
    try {
      await send(order.customerPhone, text);
      count += 1;
    } catch (error) {
      logger.error({ error, orderId: order.id }, "Failed to send a ready-order reminder");
      await releaseReminder(`pedido:${order.id}`, reminder);
    }
  }
  return count;
}

async function runReadyReminders() {
  const instanceId = instanceManager.getRuntimeSummary().find((runtime) => runtime.open)?.id;
  if (!instanceId) return;
  const count = await processReadyReminders((number, text) => instanceManager.sendText(instanceId, number, text));
  if (count) logger.info({ count }, "Ready-order reminders sent");
}

let remindersRunning = false;

async function runReminders() {
  if (!config.orderReminders || remindersRunning) return;
  remindersRunning = true;
  try {
    const count = await processOrderReminders();
    if (count) logger.info({ count }, "Order reminders sent");
  } catch (error) {
    logger.error({ error }, "Order reminders round failed");
  }
  try {
    await runReadyReminders();
  } catch (error) {
    logger.error({ error }, "Ready-order reminders round failed");
  } finally {
    remindersRunning = false;
  }
}

let avisoRunning = false;

async function runAvisoVagas() {
  if (avisoRunning) return;
  avisoRunning = true;
  try {
    const saiu = await enviarProximoAviso({
      info: () => site.storeInfo(true),
      catalogo: () => listActiveProducts() as Promise<AgentProduct[]>,
      enviar: (instanceId, remoteJid, texto) => instanceManager.sendText(instanceId, remoteJid, texto),
    });
    if (saiu) logger.info("Vacancy notice sent");
  } catch (error) {
    logger.error({ error }, "Vacancy notice round failed");
  } finally {
    avisoRunning = false;
  }
}

let provisaoRunning = false;

async function runProvisao() {
  if (provisaoRunning) return;
  provisaoRunning = true;
  try {
    await tocarProvisao();
  } catch (error) {
    logger.error({ error }, "Provision round failed");
  } finally {
    provisaoRunning = false;
  }
}

export function startWhatsappFollowupWorker() {
  void processDueWhatsappOffers();
  setInterval(() => void processDueWhatsappOffers(), 30_000).unref();
  setInterval(() => void runReminders(), 60_000).unref();
  setInterval(() => void runAvisoVagas(), 20_000).unref();
  setInterval(() => void runProvisao(), 120_000).unref();
}
