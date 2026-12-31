import {
  findBotOrderByCode,
  findLatestOpenOrderByCustomer,
  updateBotOrder,
  type BotOrder,
} from "./bot-order-repository.js";
import { extractPayment } from "./agent/payment-parse.js";
import { handleAgentTurn } from "./agent/turn.js";
import { config } from "./config.js";
import { getStoreHours } from "./store-hours.js";
import { getActivePause } from "./conversation-repository.js";
import { requestWhatsappOrder } from "./internal-order-client.js";
import { findMatchingFlow } from "./flow-repository.js";
import { runSalesAgent } from "./gemini-sales-agent.js";
import { instanceManager } from "./instance-manager.js";
import { getOrCreateLead, updateLead, type BotLead } from "./lead-repository.js";
import { logger } from "./logger.js";
import { formatProductPriceForCustomer, listActiveProducts } from "./product-repository.js";
import type { InboundMessageJob } from "./types.js";
import { expireDraftIfStale, getOrCreateDraft, markSiteLinkSent, patchDraft, type WhatsappDraft } from "./whatsapp-draft-repository.js";
import { getMissingDraftField, getNextDraftQuestion as getCanonicalNextDraftQuestion, normalizeFulfillmentType, parseBrazilianScheduledAt } from "./whatsapp-draft-state.js";
import {
  buildAwaitingAnalysisMessage,
  buildAwaitingPaymentReminderMessage,
  buildCatalogOverviewMessage,
  buildConfirmedFollowUpMessage,
  buildCustomerAwaitingPaymentMessage,
  buildCustomerOrderConfirmedMessage,
  buildCustomerOrderRejectedMessage,
  buildFallbackHelpMessage,
  buildHumanHandoffMessage,
  buildMediaRetryMessage,
  buildDeliveryMessage,
  buildOwnerHandoffAlertMessage,
  buildOwnerApprovedAckMessage,
  buildOwnerCommandHelpMessage,
  buildOwnerOrderNotFoundMessage,
  buildOwnerPaidAckMessage,
  buildOwnerPaymentReportedMessage,
  buildOwnerRejectReasonMessage,
  buildOwnerRejectedAckMessage,
  buildPaymentProofGuidanceMessage,
  buildPaymentReportedAckMessage,
  buildPendingApprovalMessage,
  buildSiteOrderInstructionsMessage,
  buildSupportPromptMessage,
  buildWelcomeMessage,
  formatWhatsAppList,
  formatWhatsAppMessage,
} from "./whatsapp-format.js";

/** Aviso de "fora do horário" com o horário REAL do painel. Sem resposta do site, não afirma nada. */
async function appendOutsideHoursNotice(text: string) {
  const hours = await getStoreHours();
  if (!hours || hours.openNow) {
    return text;
  }

  return `${text}

⏰ *Aviso de horario*
Agora estamos fora do horario de atendimento.
Horario da Vizinha: ${hours.summary}
Voce ja pode encomendar para os dias em que abrimos.`;
}

function normalizeText(value: string) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

function normalizePhone(value: string) {
  return value.replace(/\D/g, "");
}

function normalizeOutboundNumber(value: string) {
  const digits = normalizePhone(value);

  if (digits.length === 10 || digits.length === 11) {
    return `55${digits}`;
  }

  return digits;
}

function isOwnerChat(remoteJid: string) {
  return normalizePhone(remoteJid) === normalizePhone(config.ownerApprovalNumber);
}

function isGreeting(text: string) {
  return ["oi", "ola", "menu", "cardapio", "cardapio por favor"].includes(text);
}

function isMediaPlaceholderText(text: string) {
  return /^\[(audio|image|mensagem) recebida\]$/i.test(text.trim());
}

function hasMeaningfulInboundText(job: InboundMessageJob) {
  return Boolean(job.text.trim()) && !isMediaPlaceholderText(job.text);
}

function isMenuRequest(text: string) {
  return ["cardapio", "menu", "catalogo", "promocao", "promocoes"].some((term) =>
    text.includes(term)
  );
}

function indicatesPayment(text: string) {
  return ["paguei", "pagamento", "pix", "comprovante", "pago", "transferencia"].some((term) =>
    text.includes(term)
  );
}

function parseDraftPayment(text: string) {
  const normalized = normalizeText(text);
  const paymentMethod = normalized.includes("pix")
    ? "PIX"
    : normalized.includes("debito")
      ? "CARTAO_DEBITO"
      : normalized.includes("credito") || normalized.includes("cartao")
        ? "CARTAO_CREDITO"
        : null;
  const paymentPercentage = /(^|\D)50\s*%|metade/.test(normalized)
    ? 50
    : /(^|\D)100\s*%|valor total|tudo/.test(normalized)
      ? 100
      : null;
  return { paymentMethod, paymentPercentage };
}

function normalizeDraftPaymentMethod(value: unknown) {
  const normalized = normalizeText(String(value || ""));
  if (normalized.includes("pix")) return "PIX";
  if (normalized.includes("debito")) return "CARTAO_DEBITO";
  if (normalized.includes("credito") || normalized.includes("cartao")) return "CARTAO_CREDITO";
  return undefined;
}

async function sendDraftProgress(job: InboundMessageJob, lead: BotLead, draft: WhatsappDraft) {
  const products = await listActiveProducts();
  const requiresFullPayment = draft.items.some((raw) => {
    const item = raw as { productId?: string };
    return products.some((product) => product.id === item.productId && !product.permitePagamentoParcial);
  });
  if (requiresFullPayment && draft.paymentPercentage !== 100) {
    draft = await patchDraft(draft.id, { paymentPercentage: 100 }) || draft;
  }
  if (getMissingDraftField(draft, products)) {
    await sendAndTrack(job, lead, getCanonicalNextDraftQuestion(draft, products));
    return;
  }
  await submitDraft(job, lead, draft, true);
}

async function submitDraft(job: InboundMessageJob, lead: BotLead, draft: WhatsappDraft, preview = false) {
  try {
    const result = await requestWhatsappOrder(config.appUrl, config.internalOrderApiKeys, draft.id, preview);
    const data = result.data;
    if (!result.ok || !data || (preview ? !data.summary : !data.order)) {
      logger.error({ draftId: draft.id, httpStatus: result.status, code: data?.code }, "WhatsApp order request failed");
      await patchDraft(draft.id, { stage: preview ? "SUMMARY_FAILED" : "PAYMENT_FAILED" });
      const retryable = result.status >= 500 || result.status === 401;
      await sendAndTrack(job, lead, retryable
        ? "Tive um problema ao conectar com o pagamento. Seu pedido está salvo; me diga 'tente novamente' para eu tentar de novo."
        : data?.error || "Não consegui conferir o pedido agora. Seus dados estão salvos; pode pedir para tentar novamente.");
      return;
    }
    if (preview) {
      await sendAndTrack(job, lead, data.summary!);
      await patchDraft(draft.id, { stage: "AWAITING_CONFIRMATION" });
      return;
    }
    const order = data.order!;
    const code = order.code || order.id.slice(0, 8).toUpperCase();
    const amount = Number(order.chargedAmount).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
    if (data.pixCopyPaste) {
      await sendAndTrack(job, lead, `Seu pedido #${code} foi criado 😊\nValor a pagar agora: ${amount}.\nCopie o código Pix da próxima mensagem e cole no app do seu banco. Assim que o pagamento for confirmado, eu aviso por aqui.`);
      await sendAndTrack(job, lead, data.pixCopyPaste);
    } else if (data.checkoutUrl) {
      await sendAndTrack(job, lead, `Seu pedido #${code} foi criado 😊\nValor a pagar agora: ${amount}.\nPague com cartão no checkout seguro:\n${data.checkoutUrl}\nAssim que o pagamento for confirmado, eu aviso por aqui.`);
    } else {
      throw new Error("Order response missing payment instructions");
    }
  } catch (error) {
    logger.error({ draftId: draft.id, error }, "WhatsApp order connection failed");
    await patchDraft(draft.id, { stage: preview ? "SUMMARY_FAILED" : "PAYMENT_FAILED" });
    await sendAndTrack(job, lead, "Não consegui concluir a conexão. Seu pedido está salvo; me diga 'tente novamente' para tentar de novo.");
  }
}

function draftHasOrderProgress(draft: WhatsappDraft | null | undefined) {
  if (!draft || ["HANDOFF", "ABANDONED", "COMPLETED"].includes(draft.status)) return false;
  return (Array.isArray(draft.items) && draft.items.length > 0)
    || Boolean(
      draft.fulfillmentType || draft.scheduledAt || draft.deliveryStreet || draft.deliveryNumber
      || draft.deliveryNeighborhood || draft.deliveryReference || draft.paymentMethod
      || draft.paymentPercentage || draft.customerName || draft.customerEmail
    );
}

async function normalizeDraftItems(value: unknown, previousItems: unknown[] = []) {
  if (!Array.isArray(value)) return [];
  const products = await listActiveProducts();
  return value.flatMap((raw) => {
    if (!raw || typeof raw !== "object") return [];
    let item = raw as Record<string, unknown>;
    const productReference = String(item.productId || item.id || item.productName || item.produto || item.nome || "").trim();
    const normalizedReference = normalizeText(productReference);
    const matchedProduct = products.find((product) => product.id === productReference)
      || products.find((product) => normalizeText(product.nome) === normalizedReference || normalizeText(product.slug) === normalizedReference)
      || products.find((product) => normalizedReference.length > 3 && (normalizeText(product.nome).includes(normalizedReference) || normalizedReference.includes(normalizeText(product.nome))));
    const productId = matchedProduct?.id || (products.some((product) => product.id === productReference) ? productReference : "");
    const previous = previousItems.find((entry) => entry && typeof entry === "object" && (entry as Record<string, unknown>).productId === productId);
    if (previous && typeof previous === "object") {
      item = { ...previous, ...Object.fromEntries(Object.entries(item).filter(([, value]) => value !== undefined && value !== null)) };
    }
    const rawTypes = Array.isArray(item.selectedItems)
      ? item.selectedItems
      : Array.isArray(item.types)
        ? item.types
        : [];
    const selectedItems = rawTypes.flatMap((rawType) => {
      if (!rawType || typeof rawType !== "object") return [];
      const type = rawType as Record<string, unknown>;
      const tipo = String(type.tipo || type.name || "").trim();
      const quantidade = Number(type.quantidade ?? type.quantity);
      return tipo && Number.isInteger(quantidade) && quantidade > 0 ? [{ tipo, quantidade }] : [];
    });
    const selectedTotal = selectedItems.reduce((sum, selected) => sum + selected.quantidade, 0);
    const requestedUnits = Number(item.requestedUnits ?? item.totalUnits ?? item.quantidade ?? (selectedTotal || (matchedProduct?.allowsMultiple ? item.quantity : undefined)));
    if (!productId) return [];
    const quantity = matchedProduct?.allowsMultiple ? 1 : Number(item.quantity ?? (requestedUnits ? requestedUnits / Number(matchedProduct?.totalUnidades) : 0));
    return [{ productId, quantity: Number.isFinite(quantity) ? quantity : 0, requestedUnits: Number.isFinite(requestedUnits) ? requestedUnits : 0, selectedItems }];
  });
}

async function maybeHandleDeterministicDraftPayment(job: InboundMessageJob, lead: BotLead, draft: WhatsappDraft | null) {
  if (config.geminiApiKey || !draft || ["HANDOFF", "ABANDONED", "COMPLETED", "AWAITING_PAYMENT"].includes(draft.status)) return false;
  const parsed = parseDraftPayment(job.text);
  if (!parsed.paymentMethod && !parsed.paymentPercentage) return false;
  const updated = await patchDraft(draft.id, {
    paymentMethod: parsed.paymentMethod || draft.paymentMethod,
    paymentPercentage: parsed.paymentPercentage || draft.paymentPercentage,
    stage: "COLLECTING",
    lastCustomerMessageAt: new Date(),
  }) || draft;
  logger.info({
    draftId: draft.id,
    paymentMethod: updated.paymentMethod,
    paymentPercentage: updated.paymentPercentage,
  }, "Draft payment captured deterministically");
  await sendDraftProgress(job, lead, updated);
  return true;
}

async function maybeHandleDeterministicDraftSchedule(job: InboundMessageJob, lead: BotLead, draft: WhatsappDraft | null) {
  if (config.geminiApiKey || !draft || ["HANDOFF", "ABANDONED", "COMPLETED", "AWAITING_PAYMENT"].includes(draft.status) || getMissingDraftField(draft) !== "scheduledAt") return false;
  const scheduledAt = parseBrazilianScheduledAt(job.text);
  if (!scheduledAt) return false;
  const updated = await patchDraft(draft.id, { scheduledAt, stage: "COLLECTING", lastCustomerMessageAt: new Date() }) || draft;
  logger.info({ draftId: draft.id, scheduledAt }, "Draft schedule captured deterministically");
  await sendDraftProgress(job, lead, updated);
  return true;
}

function canUseSalesAgent(lead: BotLead) {
  return !["awaiting_owner_approval", "awaiting_payment_validation", "human_handoff"].includes(lead.stage);
}

function isPricingQuestion(text: string) {
  return ["valor", "valores", "preco", "precos", "preço", "preços", "quanto", "custa"].some((term) =>
    text.includes(term)
  );
}

function isHoursQuestion(text: string) {
  return ["horario", "horarios", "hora", "horas", "abre", "fecha", "funciona", "domingo", "segunda"].some(
    (term) => text.includes(term)
  );
}

function isOrderingQuestion(text: string) {
  return ["encomenda", "encomendar", "pedido", "comprar", "como faz", "como pedir"].some((term) =>
    text.includes(term)
  );
}

function isPaymentQuestion(text: string) {
  return ["pix", "pagar", "pagamento", "sinal", "entrada", "50%", "metade", "total", "cartao", "cartão"].some(
    (term) => text.includes(term)
  );
}

function isDeliveryRequest(text: string) {
  return [
    "entrega",
    "entregar",
    "entregam",
    "entregaria",
    "delivery",
    "motoboy",
    "mototaxi",
    "mototaxi",
    "uber",
    "ifood",
    "levar",
    "leva",
  ].some((term) => text.includes(term));
}

function tokenizeSearchTerms(text: string) {
  const ignoredTerms = new Set([
    "qual",
    "quais",
    "valor",
    "valores",
    "preco",
    "precos",
    "preço",
    "preços",
    "quanto",
    "custa",
    "custam",
    "tem",
    "de",
    "da",
    "do",
    "dos",
    "das",
    "uma",
    "um",
    "uns",
    "umas",
    "para",
    "com",
  ]);

  return normalizeText(text)
    .split(/[^a-z0-9]+/)
    .filter((term) => term.length >= 3 && !ignoredTerms.has(term));
}

async function buildSupportReply(text: string) {
  const normalized = normalizeText(text);

  if (isHoursQuestion(normalized)) {
    const hours = await getStoreHours();
    return formatWhatsAppMessage([
      "🕒 *Horário da Vizinha*",
      [
        hours ? `Atendemos: ${hours.summary}.` : "Não consegui consultar o horário agora. Veja no site ou aguarde a Vizinha.",
        "⏰ A tolerância de atraso é de 15 minutos para ambas as partes.",
      ],
    ]);
  }

  if (isPaymentQuestion(normalized)) {
    return formatWhatsAppMessage([
      "💳 *Como funciona o pagamento*",
      [
        "Para confirmar a encomenda, é necessário pagar pelo menos *50%* do valor.",
        "Se preferir, também pode pagar o valor total.",
        "Assim que o pedido for aprovado, eu envio as orientações de pagamento aqui no WhatsApp.",
      ],
    ]);
  }

  if (isPricingQuestion(normalized)) {
    const products = await listActiveProducts();
    const searchTerms = tokenizeSearchTerms(normalized);
    const matches = products
      .map((product) => {
        const haystack = normalizeText(`${product.nome} ${product.descricao} ${product.categoria}`);
        const score = searchTerms.reduce((total, term) => total + (haystack.includes(term) ? 1 : 0), 0);
        return { product, score };
      })
      .filter(({ score }) => (searchTerms.length > 0 ? score > 0 : true))
      .sort((a, b) => {
        if (b.score !== a.score) {
          return b.score - a.score;
        }

        return Number(a.product.preco) - Number(b.product.preco);
      })
      .slice(0, 4)
      .map(({ product }) => product);

    if (matches.length > 0) {
      return formatWhatsAppMessage([
        "💸 *Valores que encontrei no cardápio*",
        formatWhatsAppList(
          matches.map((product) => `*${product.nome}* por *${formatProductPriceForCustomer(product)}*`),
          "-"
        ),
        `📲 Se quiser ver tudo certinho, aqui está o cardápio completo:\n${config.cardapioUrl}`,
      ]);
    }

    if (products.length > 0) {
      return formatWhatsAppMessage([
        "💸 *Sobre os valores*",
        "Posso te adiantar alguns itens do cardápio:",
        formatWhatsAppList(
          products.slice(0, 3).map((product) => `*${product.nome}* por *${formatProductPriceForCustomer(product)}*`),
          "-"
        ),
        `📲 Cardápio completo: ${config.cardapioUrl}`,
      ]);
    }
  }

  if (isOrderingQuestion(normalized)) {
    return buildSiteOrderInstructionsMessage(config.cardapioUrl);
  }

  return null;
}

async function maybeHandleSupportQuestion(job: InboundMessageJob, lead: BotLead) {
  const normalized = normalizeText(job.text);
  const reply = await buildSupportReply(job.text);

  if (!reply) {
    return false;
  }

  const nextLead = await updateLead(lead.id, {
    lastInboundText: job.text,
    stage: lead.stage === "new" ? "awaiting_intent" : lead.stage,
    intent: isPricingQuestion(normalized) ? "valores" : isPaymentQuestion(normalized) ? "pagamento" : "duvida",
  });

  await sendAndTrack(job, nextLead || lead, reply);
  return true;
}

async function maybeHandleDeliveryRequest(job: InboundMessageJob, lead: BotLead) {
  const normalized = normalizeText(job.text);

  if (!isDeliveryRequest(normalized)) {
    return false;
  }

  const nextLead = await updateLead(lead.id, {
    lastInboundText: job.text,
    stage: lead.stage === "new" ? "awaiting_intent" : lead.stage,
    intent: "entrega",
    observacoes: "Cliente perguntou sobre entrega; tabela de taxas e checkout enviados.",
  });

  await sendAndTrack(job, nextLead || lead, buildDeliveryMessage(config.cardapioUrl));
  return true;
}

async function sendAndTrack(job: InboundMessageJob, lead: BotLead | null, text: string) {
  const outboundText = !lead?.lastOutboundText ? await appendOutsideHoursNotice(text) : text;
  logger.info(
    {
      instanceId: job.instanceId,
      remoteJid: job.remoteJid,
      leadId: lead?.id || null,
      outboundPreview: outboundText.slice(0, 160),
    },
    "Attempting to send outbound message"
  );

  await instanceManager.sendText(job.instanceId, job.remoteJid, outboundText);

  if (outboundText.includes(config.cardapioUrl)) {
    const draft = await getOrCreateDraft(job.instanceId, job.remoteJid, job.phoneNumber);
    if (draft) await markSiteLinkSent(draft.id);
  }

  if (lead) {
    await updateLead(lead.id, { lastOutboundText: outboundText });
  }
}

async function sendTextToNumber(
  instanceId: string,
  number: string,
  text: string,
  options?: { appendOutsideHoursNotice?: boolean }
) {
  const outboundText = options?.appendOutsideHoursNotice ? await appendOutsideHoursNotice(text) : text;
  await instanceManager.sendText(instanceId, normalizeOutboundNumber(number), outboundText);
}

async function sendIntro(job: InboundMessageJob, lead: BotLead | null) {
  await sendAndTrack(job, lead, buildWelcomeMessage(config.cardapioUrl));
}

async function sendCatalogOverview(job: InboundMessageJob, lead: BotLead | null) {
  const products = await listActiveProducts();
  const promoHighlights = products
    .filter((item) => item.emPromocao)
    .slice(0, 3)
    .map((item) => ({ nome: item.nome, preco: formatProductPriceForCustomer(item) }));

  await sendAndTrack(job, lead, buildCatalogOverviewMessage(config.cardapioUrl, promoHighlights));
}

async function notifyCustomerOrderRejected(instanceId: string, order: BotOrder) {
  await sendTextToNumber(
    instanceId,
    order.customerRemoteJid,
    buildCustomerOrderRejectedMessage(order.code, config.cardapioUrl, order.ownerReason),
    { appendOutsideHoursNotice: true }
  );
}

async function notifyCustomerAwaitingPayment(instanceId: string, order: BotOrder) {
  await sendTextToNumber(
    instanceId,
    order.customerRemoteJid,
    buildCustomerAwaitingPaymentMessage(order.code, config.pixKey),
    { appendOutsideHoursNotice: true }
  );
}

async function notifyCustomerOrderConfirmed(instanceId: string, order: BotOrder) {
  await sendTextToNumber(
    instanceId,
    order.customerRemoteJid,
    buildCustomerOrderConfirmedMessage(order.code, order.horarioEntrega, order.paymentStatus),
    { appendOutsideHoursNotice: true }
  );
}

function parseOwnerCommand(text: string) {
  const approveMatch = text.match(/^(aprovar|aprovado|aceitar|aceito)\s+([a-z0-9]{6})$/i);
  if (approveMatch) {
    return { type: "APPROVE" as const, code: approveMatch[2].toUpperCase() };
  }

  const paidMatch = text.match(/^pago\s+(metade|total)\s+([a-z0-9]{6})$/i);
  if (paidMatch) {
    return {
      type: "PAID" as const,
      payment:
        paidMatch[1].toLowerCase() === "total"
          ? ("FULL" as const)
          : ("HALF" as const),
      code: paidMatch[2].toUpperCase(),
    };
  }

  const rejectMatch = text.match(/^(recusar|reprovar|negar)\s+([a-z0-9]{6})(?:\s+(.+))?$/i);
  if (rejectMatch) {
    return {
      type: "REJECT" as const,
      code: rejectMatch[2].toUpperCase(),
      reason: rejectMatch[3]?.trim() || "",
    };
  }

  return null;
}

async function handleOwnerMessage(job: InboundMessageJob) {
  const command = parseOwnerCommand(job.text.trim());

  if (!command) {
    await sendTextToNumber(job.instanceId, job.remoteJid, buildOwnerCommandHelpMessage());
    return true;
  }

  const order = await findBotOrderByCode(job.instanceId, command.code);

  if (!order) {
    await sendTextToNumber(job.instanceId, job.remoteJid, buildOwnerOrderNotFoundMessage(command.code));
    return true;
  }

  if (command.type === "REJECT" && !command.reason) {
    await sendTextToNumber(job.instanceId, job.remoteJid, buildOwnerRejectReasonMessage(command.code));
    return true;
  }

  if (command.type === "APPROVE") {
    if (order.status === "AWAITING_PAYMENT" || order.status === "PAYMENT_REPORTED" || order.status === "CONFIRMED") {
      await sendTextToNumber(job.instanceId, job.remoteJid, buildOwnerApprovedAckMessage(command.code));
      return true;
    }

    const updated = await updateBotOrder(order.id, {
      status: "AWAITING_PAYMENT",
      ownerReason: null,
    });

    await notifyCustomerAwaitingPayment(job.instanceId, updated || order);
    if (order.leadId) {
      await updateLead(order.leadId, {
        stage: "awaiting_payment_validation",
        status: "qualified",
      });
    }
    await sendTextToNumber(job.instanceId, job.remoteJid, buildOwnerApprovedAckMessage(command.code));
    return true;
  }

  if (command.type === "PAID") {
    if (order.status === "CONFIRMED" && order.paymentStatus === command.payment) {
      await sendTextToNumber(job.instanceId, job.remoteJid, buildOwnerPaidAckMessage(command.code));
      return true;
    }

    const updated = await updateBotOrder(order.id, {
      status: "CONFIRMED",
      paymentStatus: command.payment,
      ownerReason: null,
    });

    await notifyCustomerOrderConfirmed(job.instanceId, updated || order);
    if (order.leadId) {
      await updateLead(order.leadId, {
        stage: "confirmed",
        status: "closed",
      });
    }
    await sendTextToNumber(job.instanceId, job.remoteJid, buildOwnerPaidAckMessage(command.code));
    return true;
  }

  const updated = await updateBotOrder(order.id, {
    status: "REJECTED",
    ownerReason: command.reason,
  });

  await notifyCustomerOrderRejected(job.instanceId, updated || order);
  await sendTextToNumber(job.instanceId, job.remoteJid, buildOwnerRejectedAckMessage(command.code));
  return true;
}

function getCustomerLabel(order: BotOrder) {
  return order.customerName || order.customerPhoneNumber || order.customerRemoteJid;
}

function getLeadLabel(lead: BotLead) {
  return lead.nome || lead.pushName || lead.phoneNumber || lead.remoteJid;
}

async function transferToHumanAttendant(job: InboundMessageJob, lead: BotLead, reply?: string) {
  const draft = await getOrCreateDraft(job.instanceId, job.remoteJid, job.phoneNumber);
  if (draft) await patchDraft(draft.id, { stage: "HANDOFF", status: "HANDOFF", whatsappOfferDueAt: null });
  const nextLead = await updateLead(lead.id, {
    stage: "human_handoff",
    status: "handoff",
    lastInboundText: job.text,
  });

  const handoffLead = nextLead || lead;
  await sendAndTrack(job, handoffLead, reply || buildHumanHandoffMessage());
  await sendTextToNumber(
    job.instanceId,
    config.ownerApprovalNumber,
    buildOwnerHandoffAlertMessage(getLeadLabel(handoffLead), job.text, handoffLead.lastOutboundText)
  );
  return true;
}

async function handleExistingOpenOrder(job: InboundMessageJob, lead: BotLead) {
  const text = normalizeText(job.text);
  const openOrder = await findLatestOpenOrderByCustomer(job.instanceId, job.remoteJid);

  if (!openOrder) {
    return false;
  }

  if (openOrder.status === "PENDING_OWNER_APPROVAL") {
    await updateLead(lead.id, {
      stage: "awaiting_owner_approval",
      status: "pending_owner_approval",
      lastInboundText: job.text,
    });

    await sendAndTrack(job, lead, buildPendingApprovalMessage(openOrder.code));
    return true;
  }

  if (openOrder.status === "AWAITING_PAYMENT" || openOrder.status === "PAYMENT_REPORTED") {
    if (indicatesPayment(text)) {
      const updated = await updateBotOrder(openOrder.id, { status: "PAYMENT_REPORTED" });
      await sendTextToNumber(
        job.instanceId,
        config.ownerApprovalNumber,
        buildOwnerPaymentReportedMessage(openOrder.code, getCustomerLabel(openOrder))
      );
      await updateLead(lead.id, {
        stage: "awaiting_payment_validation",
        status: "awaiting_payment_validation",
        lastInboundText: job.text,
      });
      await sendAndTrack(job, lead, buildPaymentReportedAckMessage((updated || openOrder).code));
      return true;
    }

    await sendAndTrack(job, lead, buildAwaitingPaymentReminderMessage(openOrder.code, config.pixKey));
    return true;
  }

  return false;
}

async function maybeHandleSalesAgent(job: InboundMessageJob, lead: BotLead, draft: WhatsappDraft | null) {
  if (!config.geminiApiKey || !canUseSalesAgent(lead)) {
    return false;
  }

  const agentResult = await runSalesAgent(job, lead, draft);

  if (!agentResult?.reply) {
    return false;
  }

  if (agentResult.status === "handoff") {
    if (draft) await patchDraft(draft.id, { status: "HANDOFF", stage: "HANDOFF", whatsappOfferDueAt: null });
    return transferToHumanAttendant(job, lead, agentResult.reply);
  }

  let currentDraft = draft;
  let draftChanged = false;
  if (draft) {
    const extracted = agentResult.extracted || {};
    if (extracted.items !== undefined) {
      const normalizedItems = await normalizeDraftItems(extracted.items, draft.items);
      if (normalizedItems.length) extracted.items = normalizedItems;
      else delete extracted.items;
    }
    if (extracted.paymentMethod !== undefined) {
      extracted.paymentMethod = normalizeDraftPaymentMethod(extracted.paymentMethod);
    }
    const fulfillmentType = normalizeFulfillmentType(extracted.fulfillmentType);
    if (fulfillmentType) extracted.fulfillmentType = fulfillmentType;
    else delete extracted.fulfillmentType;
    const scheduledAt = parseBrazilianScheduledAt(job.text) || parseBrazilianScheduledAt(extracted.scheduledAt ?? agentResult.horarioEntrega);
    if (scheduledAt) extracted.scheduledAt = scheduledAt;
    else delete extracted.scheduledAt;
    if (!extracted.customerName && agentResult.nome) extracted.customerName = agentResult.nome;
    if (typeof extracted.phone === "string") extracted.phone = extracted.phone.replace(/\D/g, "");
    // O cliente respondeu o pagamento ("50% no crédito") mas o modelo não extraiu: o código lê da mensagem.
    const typedPayment = extractPayment(job.text);
    if (!extracted.paymentPercentage && !draft.paymentPercentage && typedPayment.percentual) extracted.paymentPercentage = typedPayment.percentual;
    if (!extracted.paymentMethod && !draft.paymentMethod && typedPayment.forma) extracted.paymentMethod = typedPayment.forma.toUpperCase();
    const allowed =["phone", "customerName", "customerEmail", "fulfillmentType", "scheduledAt", "deliveryStreet", "deliveryNumber", "deliveryNeighborhood", "deliveryReference", "paymentMethod", "paymentPercentage", "items"];
    const patch = Object.fromEntries(allowed.filter((key) => extracted[key] !== undefined && extracted[key] !== null && extracted[key] !== ""
      && JSON.stringify(extracted[key]) !== JSON.stringify(draft[key as keyof WhatsappDraft])).map((key) => [key, extracted[key]]));
    patch.lastCustomerMessageAt = new Date();
    const extractedOrderProgress = Object.keys(patch).some((key) => key !== "lastCustomerMessageAt");
    draftChanged = extractedOrderProgress;
    if (extractedOrderProgress && agentResult.action !== "CANCEL_DRAFT") {
      Object.assign(patch, { stage: "COLLECTING", status: "ACTIVE", whatsappOfferDueAt: null });
    }
    if (agentResult.action === "SEND_SITE" && !draftHasOrderProgress(draft) && !extractedOrderProgress) await markSiteLinkSent(draft.id);
    else if (agentResult.action === "START_WHATSAPP_ORDER") Object.assign(patch, { stage: "COLLECTING", status: "ACTIVE", whatsappOfferDueAt: null });
    else if (agentResult.action === "CANCEL_DRAFT") Object.assign(patch, { stage: "CANCELLED", status: "ABANDONED", whatsappOfferDueAt: null });
    currentDraft = await patchDraft(draft.id, patch) || draft;
    logger.info({
      draftId: draft.id,
      action: agentResult.action,
      extractedFields: Object.keys(patch),
      itemCount: Array.isArray(currentDraft.items) ? currentDraft.items.length : 0,
      paymentMethod: currentDraft.paymentMethod,
    }, "Structured sales action persisted");
    if (agentResult.action === "CONFIRM_ORDER") {
      const missingField = getMissingDraftField(currentDraft, await listActiveProducts());
      if (missingField || draft.stage !== "AWAITING_CONFIRMATION" || extractedOrderProgress) {
        logger.warn({ draftId: currentDraft.id, missingField }, "Blocked incomplete WhatsApp order confirmation");
        await sendDraftProgress(job, lead, currentDraft);
        return true;
      }
      await submitDraft(job, lead, currentDraft);
      return true;
    }
  }

  const nextLead = await updateLead(lead.id, {
    lastInboundText: job.text,
    stage: agentResult.stage || lead.stage,
    status: agentResult.status || lead.status,
    intent: agentResult.intent ?? lead.intent,
    nome: agentResult.nome ?? lead.nome,
    eventoDetalhes: agentResult.eventoDetalhes ?? lead.eventoDetalhes,
    horarioEntrega: agentResult.horarioEntrega ?? lead.horarioEntrega,
    menuCategoria: agentResult.menuCategoria ?? lead.menuCategoria,
    bairroRetirada: agentResult.bairroRetirada ?? lead.bairroRetirada,
    observacoes: agentResult.observacoes ?? lead.observacoes,
  });

  const activeOrderInProgress = draftHasOrderProgress(currentDraft);
  const normalizedReply = normalizeText(agentResult.reply);
  const genericFlowBreaker = agentResult.reply.includes(config.cardapioUrl)
    || normalizedReply.includes("como funciona o pagamento")
    || normalizedReply.includes("como fazer sua encomenda");
  const structuredCollectionAction = agentResult.action?.startsWith("SET_")
    || agentResult.action === "START_WHATSAPP_ORDER";
  if (activeOrderInProgress && (draftChanged || structuredCollectionAction || agentResult.action === "SHOW_SUMMARY" || genericFlowBreaker)) {
    await sendDraftProgress(job, nextLead || lead, currentDraft!);
  } else {
    await sendAndTrack(job, nextLead || lead, agentResult.reply);
  }
  return true;
}

async function handleLeadFunnel(job: InboundMessageJob, lead: BotLead) {
  const text = normalizeText(job.text);
  const openOrder = await findLatestOpenOrderByCustomer(job.instanceId, job.remoteJid);

  if (openOrder?.status === "AWAITING_PAYMENT" || openOrder?.status === "PAYMENT_REPORTED") {
    if (indicatesPayment(text)) {
      const updated = await updateBotOrder(openOrder.id, { status: "PAYMENT_REPORTED" });
      await sendTextToNumber(
        job.instanceId,
        config.ownerApprovalNumber,
        buildOwnerPaymentReportedMessage(openOrder.code, getCustomerLabel(openOrder))
      );
      await updateLead(lead.id, {
        stage: "awaiting_payment_validation",
        status: "awaiting_payment_validation",
        lastInboundText: job.text,
      });
      await sendAndTrack(job, lead, buildPaymentReportedAckMessage((updated || openOrder).code));
      return true;
    }

    await sendAndTrack(job, lead, buildAwaitingPaymentReminderMessage(openOrder.code, config.pixKey));
    return true;
  }

  if (lead.stage === "new") {
    if (await maybeHandleSupportQuestion(job, lead)) {
      return true;
    }

    await updateLead(lead.id, {
      stage: "awaiting_intent",
      lastInboundText: job.text,
      pushName: job.pushName || lead.pushName,
    });
    await sendIntro(job, lead);
    return true;
  }

  if (lead.stage === "awaiting_intent") {
    if (text === "1") {
      await updateLead(lead.id, {
        stage: "site_order_guided",
        intent: "encomenda",
        status: "qualified",
        lastInboundText: job.text,
      });
      await sendAndTrack(job, lead, buildSiteOrderInstructionsMessage(config.cardapioUrl));
      return true;
    }

    if (text === "2" || isMenuRequest(text)) {
      await sendCatalogOverview(job, lead);
      await updateLead(lead.id, { lastInboundText: job.text });
      return true;
    }

    if (text === "3") {
      await sendAndTrack(job, lead, buildSupportPromptMessage());
      await updateLead(lead.id, { lastInboundText: job.text });
      return true;
    }

    if (await maybeHandleSupportQuestion(job, lead)) {
      return true;
    }

    await sendIntro(job, lead);
    return true;
  }

  if (
    lead.stage === "site_order_guided" ||
    lead.stage === "awaiting_event_details" ||
    lead.stage === "awaiting_name" ||
    lead.stage === "awaiting_delivery_time" ||
    lead.stage === "awaiting_notes"
  ) {
    if (await maybeHandleSupportQuestion(job, lead)) {
      return true;
    }

    await updateLead(lead.id, {
      stage: "site_order_guided",
      lastInboundText: job.text,
    });
    await sendAndTrack(job, lead, buildSiteOrderInstructionsMessage(config.cardapioUrl));
    return true;
  }

  if (lead.stage === "awaiting_owner_approval" || lead.stage === "awaiting_payment_validation") {
    await updateLead(lead.id, { lastInboundText: job.text });
    await sendAndTrack(job, lead, buildAwaitingAnalysisMessage());
    return true;
  }

  if (lead.stage === "human_handoff") {
    await updateLead(lead.id, { lastInboundText: job.text });
    return true;
  }

  if (lead.stage === "confirmed") {
    await updateLead(lead.id, { lastInboundText: job.text });
    await sendAndTrack(job, lead, buildConfirmedFollowUpMessage(config.cardapioUrl));
    return true;
  }

  return false;
}

export async function processInboundMessage(job: InboundMessageJob, turn?: { hasNewer: () => boolean }): Promise<void | "refazer"> {
  const normalized = normalizeText(job.text);
  const hasMeaningfulText = hasMeaningfulInboundText(job);
  logger.info(
    {
      instanceId: job.instanceId,
      remoteJid: job.remoteJid,
      normalizedText: normalized,
      mediaKind: job.mediaKind,
    },
    "processInboundMessage started"
  );

  if (isOwnerChat(job.remoteJid)) {
    await handleOwnerMessage(job);
    return;
  }

  // A Vizinha assumiu a conversa (respondeu pelo celular ou o bot chamou um humano): o bot fica quieto.
  const pause = await getActivePause(job.instanceId, job.remoteJid, job.remoteJidAlt);
  if (pause) {
    logger.info(
      { instanceId: job.instanceId, remoteJid: job.remoteJid, pausedUntil: pause.pausedUntil, pausedBy: pause.pausedBy },
      "Conversation paused for human attendance; bot will not answer"
    );
    return;
  }

  const lead = await getOrCreateLead({
    instanceId: job.instanceId,
    remoteJid: job.remoteJid,
    pushName: job.pushName,
  });
  const draftBefore = await getOrCreateDraft(job.instanceId, job.remoteJid, job.phoneNumber);
  const draft = draftBefore
    ? (await patchDraft(draftBefore.id, { lastCustomerMessageAt: job.receivedAt })) ?? draftBefore
    : null;

  // Agente com ferramentas: o modelo conversa, o código valida cada alteração do pedido.
  const useAgent = config.agentMode === "tools" && Boolean(config.geminiApiKey) && Boolean(draftBefore) && Boolean(draft);
  logger.info(
    { instanceId: job.instanceId, path: useAgent ? "agent" : "legacy", agentMode: config.agentMode, hasDraft: Boolean(draft) },
    "Inbound message routed"
  );
  if (useAgent && draftBefore && draft) {
    if (job.mediaKind && !hasMeaningfulText) {
      await sendAndTrack(job, lead, buildMediaRetryMessage(job.mediaKind));
      return;
    }

    const { draft: fresh, expired } = await expireDraftIfStale(draftBefore, config.draftTtlHours);
    const turnDraft = expired
      ? (await patchDraft(fresh.id, { lastCustomerMessageAt: job.receivedAt })) ?? fresh
      : draft;
    return handleAgentTurn(job, lead, turnDraft, { draftExpired: expired, hasNewer: turn?.hasNewer });
  }

  if (!lead) {
    if (job.mediaKind && !hasMeaningfulText) {
      await instanceManager.sendText(job.instanceId, job.remoteJid, buildMediaRetryMessage(job.mediaKind));
      return;
    }

    await sendIntro(job, null);
    return;
  }

  if (job.mediaKind && !hasMeaningfulText) {
    await sendAndTrack(job, lead, buildMediaRetryMessage(job.mediaKind));
    return;
  }

  if (draft && ["AWAITING_CONFIRMATION", "SUMMARY_FAILED", "PAYMENT_FAILED", "ORDER_CREATED"].includes(draft.stage)
    && /^(pode( sim)?|sim|confirmo|confirmar|tente novamente|tenta novamente|tentar novamente|ok)[.! ]*$/.test(normalized)) {
    if (draft.stage === "SUMMARY_FAILED") await sendDraftProgress(job, lead, draft);
    else if (!getMissingDraftField(draft, await listActiveProducts())) await submitDraft(job, lead, draft);
    else await sendDraftProgress(job, lead, draft);
    return;
  }

  if (await maybeHandleDeterministicDraftPayment(job, lead, draft)) {
    return;
  }

  if (await maybeHandleDeterministicDraftSchedule(job, lead, draft)) {
    return;
  }

  if (await handleExistingOpenOrder(job, lead)) {
    return;
  }

  // Durante uma conversa de venda, o agente estruturado precisa extrair junto
  // modalidade, endereco e pagamento. A resposta generica de entrega e apenas fallback.
  if (await maybeHandleSalesAgent(job, lead, draft)) {
    return;
  }

  if (await maybeHandleDeliveryRequest(job, lead)) {
    return;
  }

  const hasActiveDraftProgress = draftHasOrderProgress(draft);
  const handledByFunnel = hasActiveDraftProgress ? false : await handleLeadFunnel(job, lead);
  if (handledByFunnel) {
    return;
  }

  if (config.geminiApiKey) {
    const agentResult = await runSalesAgent(job, lead, draft);

    if (agentResult?.reply) {
      if (agentResult.status === "handoff") {
        await transferToHumanAttendant(job, lead, agentResult.reply);
        return;
      }

      await sendAndTrack(job, lead, agentResult.reply);
      await updateLead(lead.id, {
        lastInboundText: job.text,
        stage: agentResult.stage || lead.stage,
        status: agentResult.status || lead.status,
        intent: agentResult.intent ?? lead.intent,
        nome: agentResult.nome ?? lead.nome,
        eventoDetalhes: agentResult.eventoDetalhes ?? lead.eventoDetalhes,
        horarioEntrega: agentResult.horarioEntrega ?? lead.horarioEntrega,
        menuCategoria: agentResult.menuCategoria ?? lead.menuCategoria,
        bairroRetirada: agentResult.bairroRetirada ?? lead.bairroRetirada,
        observacoes: agentResult.observacoes ?? lead.observacoes,
      });
      return;
    }
  }

  const matchedFlow = await findMatchingFlow(job.instanceId, job.text);
  if (matchedFlow) {
    await sendAndTrack(job, lead, matchedFlow.resposta);
    await updateLead(lead.id, { lastInboundText: job.text });
    return;
  }

  if (isMenuRequest(normalized)) {
    await updateLead(lead.id, { lastInboundText: job.text });
    await sendCatalogOverview(job, lead);
    return;
  }

  if (await maybeHandleSupportQuestion(job, lead)) {
    return;
  }

  if (isGreeting(normalized)) {
    await updateLead(lead.id, {
      stage: "awaiting_intent",
      lastInboundText: job.text,
    });
    await sendIntro(job, lead);
    return;
  }

  if (indicatesPayment(normalized)) {
    await sendAndTrack(job, lead, buildPaymentProofGuidanceMessage(config.cardapioUrl));
    await updateLead(lead.id, { lastInboundText: job.text });
    return;
  }

  await sendAndTrack(job, lead, buildFallbackHelpMessage(config.cardapioUrl));
  await updateLead(lead.id, { lastInboundText: job.text });
}
