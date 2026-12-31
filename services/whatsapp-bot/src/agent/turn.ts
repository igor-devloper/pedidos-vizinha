import { config } from "../config.js";
import {
  getActivePause,
  getRecentMessages,
  hasOutboundMessage,
  logMessage,
  pauseConversation,
  sentRecently,
} from "../conversation-repository.js";
import { instanceManager } from "../instance-manager.js";
import { updateLead, type BotLead } from "../lead-repository.js";
import { logger } from "../logger.js";
import { listActiveProducts } from "../product-repository.js";
import { listUpcomingOrders } from "../customer-order-repository.js";
import type { InboundMessageJob } from "../types.js";
import { patchDraft, resetDraft, type WhatsappDraft } from "../whatsapp-draft-repository.js";
import { buildOwnerHandoffAlertMessage } from "../whatsapp-format.js";
import { historyToContents, runAgentLoop, type AgentContent } from "./agent-loop.js";
import {
  addMoneyFromToolResult,
  buildCorrectionNotice,
  catalogMoney,
  findUnverifiedMoney,
  needsMenuAfterReply,
} from "./guard.js";
import { applyStock, type AgentProduct } from "./cart.js";
import { flavorsNotice, stockShortage, stockShortageMessage } from "./stock-notice.js";
import { calendarLines, calendarNotice, calendarReply, contradictionNotice, dayStatus, findCalendarContradictions, mentionedDates, type DayStatus } from "./calendar.js";
import { nameFromProfile } from "./customer-name.js";
import { knownAddressText } from "./address-check.js";
import { knownFlavorTexts } from "./flavor-check.js";
import { asksForNewOrder, claimsOrderChange, customerOrdersNotice, existingOrderReply, mentionsExistingOrder, orderLines, type CustomerOrder } from "./customer-orders.js";
import { alreadyToldClosed, BOT_NAME, claimsBooked, claimsTalkedToOwner, closedAgreedDay, closedDayNotice, closedDayReply, explainsPaymentRule, INTRO_VALID_DAYS, introMessage, NOT_BOOKED_REPLY, PAY_LATER_REMINDER, saysAlreadyPaid, tellsClosed, willPayLater } from "./unpaid-order.js";
import { priceNotice, spokenMoney } from "./preco.js";
import { createGeminiModel } from "./gemini-model.js";
import { buildSystemPrompt } from "./prompt.js";
import { createSiteApi, type StoreInfo } from "./site-api.js";
import { deliveryFeesFrom, LOCAL_DELIVERY_FEES } from "./delivery-area.js";
import { buildFacts, claimsPaymentChange, writesPixKey, deniesDelivery, findInventedClaims, findUnknownStreets, mentionedDeliveryArea, sanitizeReply } from "./facts.js";
import { extractPayment } from "./payment-parse.js";
import { isRepeatingItself } from "./repetition.js";
import { describeDraft, missingFields, parseLines, type DraftState } from "./state.js";
import { buildMenuMessage, executeTool, isClearConfirmation, type ToolDeps } from "./tools.js";

const FALLBACK_REPLY = "Só um instante, a Vizinha já te responde por aqui. 🙏";
const PROOF_REPLY = "Recebi seu comprovante! 🙏 A Vizinha vai conferir e já te responde.";
const CONFUSED_REPLY = "Desculpe, não entendi direito. Pode me explicar de outro jeito?";
const UNVERIFIED_REPLY = "Isso eu não consigo confirmar por aqui. Posso te ajudar com o cardápio, os horários e o seu pedido. 😊";
const OWNER_FAILURE_ALERT_COOLDOWN_MS = 30 * 60_000;

const lastOwnerFailureAlertAt = new Map<string, number>();
const site = createSiteApi();

export function ownerJid() {
  return `${config.ownerApprovalNumber.replace(/\D/g, "")}@s.whatsapp.net`;
}

function customerLabel(job: InboundMessageJob, lead: BotLead | null, draft: DraftState) {
  return draft.customerName || lead?.nome || job.pushName || lead?.pushName || draft.phone || job.remoteJid;
}

async function buildStoreLine(): Promise<{ line: string; info: StoreInfo | null }> {
  try {
    const info = await site.storeInfo();
    const status = info.closedByOwner
      ? "A loja está FECHADA no painel hoje (não recebe encomendas para hoje, mas aceita para outros dias)"
      : info.openNow
        ? `A loja está ABERTA agora (hoje ${info.todayHours})`
        : `A loja está FECHADA agora (hoje: ${info.todayHours}); aceita encomendas para os dias abertos da agenda`;
    return { line: status, info };
  } catch (error) {
    logger.warn({ error }, "Could not load store info for the agent prompt");
    return { line: "Status da loja indisponível agora: use ver_horarios antes de afirmar horários.", info: null };
  }
}

/**
 * Resposta fixa depois de registrar o pagamento. Devolve null quando o modelo deve continuar
 * (falta algo que não é pagamento, ou o resumo não pôde ser montado).
 */
async function buildPaymentReply(
  result: Record<string, unknown>,
  stillMissing: string[],
  args: { percentual?: number; forma?: string },
  deps: ToolDeps,
): Promise<string[] | null> {
  if (result.ok === false) {
    return [`${String(result.erro)}\n\nPode ser pagando *100%* agora? Se sim, me diga também se prefere *Pix*, *cartão de crédito* ou *cartão de débito*. 😊`];
  }

  const needPercent = stillMissing.some((field) => /50% ou 100%/.test(field));
  const needMethod = stillMissing.some((field) => /forma de pagamento/.test(field));
  const onlyPaymentLeft = stillMissing.every((field) => /50% ou 100%|forma de pagamento/.test(field));
  if (!onlyPaymentLeft) return null;

  if (needPercent && needMethod) return null;
  if (needPercent) return [`Anotei! Você prefere pagar *50%* agora ou *100%*? 😊`];
  if (needMethod) return [`Anotei *${args.percentual}%*! E a forma de pagamento: *Pix*, *cartão de crédito* ou *cartão de débito*? 😊`];

  // Pagamento completo e pedido completo: o resumo oficial sai direto.
  const summary = await executeTool("ver_resumo", {}, deps);
  return summary.ok === false ? null : [];
}

/** Pausa o bot na conversa e avisa a Vizinha. Usado pela ferramenta chamar_humano. */
export async function handOffToHuman(job: InboundMessageJob, lead: BotLead | null, draft: DraftState, reason: string) {
  await pauseConversation(job.instanceId, job.remoteJid, config.handoffPauseHours, reason, "agent", job.remoteJidAlt);
  await patchDraft(draft.id, { status: "HANDOFF", stage: "HANDOFF", whatsappOfferDueAt: null });
  if (lead) {
    await updateLead(lead.id, { stage: "human_handoff", status: "handoff", lastInboundText: job.text });
  }

  const alert = [
    buildOwnerHandoffAlertMessage(customerLabel(job, lead, draft), job.text, lead?.lastOutboundText),
    `📝 *Motivo:* ${reason}`,
    `⏸️ O bot ficará pausado nesta conversa por ${config.handoffPauseHours}h. Para retomar antes, use o painel.`,
  ].join("\n\n");
  await instanceManager.sendText(job.instanceId, config.ownerApprovalNumber, alert).catch((error) => {
    logger.error({ error }, "Failed to alert the owner about a handoff");
  });
}

/**
 * Um turno do agente: monta o contexto, deixa o Gemini conversar e chamar ferramentas, e envia
 * a resposta. O pedido só muda por ferramentas; o código valida tudo.
 */
export async function handleAgentTurn(
  job: InboundMessageJob,
  lead: BotLead | null,
  initialDraft: WhatsappDraft,
  options: { draftExpired?: boolean; hasNewer?: () => boolean } = {},
): Promise<void | "refazer"> {
  let draft: WhatsappDraft = initialDraft;
  let sentCount = 0;
  /** Apresentação do bot, enviada antes da primeira resposta da conversa. */
  let intro: string | null = null;

  const send = async (text: string) => {
    if (!text.trim()) return;
    // A Vizinha pode ter assumido enquanto o modelo pensava: aí o bot não fala por cima.
    const pause = await getActivePause(job.instanceId, job.remoteJid, job.remoteJidAlt);
    if (pause && pause.pausedBy !== "agent") {
      logger.info({ instanceId: job.instanceId, remoteJid: job.remoteJid }, "Owner took over during the turn; reply dropped");
      return;
    }
    if (intro) {
      const presentation = intro;
      intro = null;
      await instanceManager.sendText(job.instanceId, job.remoteJid, presentation);
    }
    await instanceManager.sendText(job.instanceId, job.remoteJid, text);
    sentCount += 1;
  };

  let products = (await listActiveProducts()) as AgentProduct[];
  if (products.length === 0) {
    logger.error({ instanceId: job.instanceId }, "No active products; handing the conversation to the owner");
    await handOffToHuman(job, lead, draft, "Não consegui carregar o cardápio do banco.");
    await send("Um instante, vou chamar a Vizinha para te ajudar. 🙏");
    return;
  }

  const { line: storeLine, info: storeInfo } = await buildStoreLine();
  products = applyStock(products, storeInfo?.estoque);
  const firstContact = !(await hasOutboundMessage(job.instanceId, job.remoteJid));

  // Pedidos já feitos (site, painel ou WhatsApp). Sem eles o bot vende de novo para quem já comprou.
  const customerOrders: CustomerOrder[] = await listUpcomingOrders(draft.phone).catch((error) => {
    logger.error({ error }, "Could not load the customer's orders");
    return [];
  });

  const hasPaidOrder = customerOrders.some((order) => order.status !== "PENDING");
  if (!(await sentRecently(job.instanceId, job.remoteJid, BOT_NAME, INTRO_VALID_DAYS))) {
    intro = introMessage(config.businessName, hasPaidOrder);
  }

  // Mensagens que seguem a resposta do modelo (o cardápio vem logo depois da saudação).
  const afterReply: string[] = [];

  // O nome vem do perfil do WhatsApp; o resumo mostra e o cliente corrige se quiser.
  const profileName = lead?.nome?.trim() || nameFromProfile(job.pushName || lead?.pushName);
  if (!draft.customerName?.trim() && profileName) {
    draft = (await patchDraft(draft.id, { customerName: profileName })) ?? draft;
  }

  const deps: ToolDeps = {
    products,
    getDraft: () => draft,
    async patchDraft(patch) {
      draft = (await patchDraft(draft.id, patch)) ?? draft;
      return draft;
    },
    async resetDraft() {
      draft = (await resetDraft(draft)) ?? draft;
      if (profileName) draft = (await patchDraft(draft.id, { customerName: profileName })) ?? draft;
      return draft;
    },
    api: site,
    send,
    sendAfterReply: (text) => {
      afterReply.push(text);
    },
    async notifyOwner(text) {
      await instanceManager.sendText(job.instanceId, config.ownerApprovalNumber, text).catch((error) => {
        logger.error({ error }, "Failed to notify the owner");
      });
    },
    handoff: (reason) => handOffToHuman(job, lead, draft, [reason, ...orderLines(customerOrders).map((line) => `Pedido ${line}`)].join("\n")),
    lastCustomerText: () => job.text,
    now: () => new Date(),
    business: {
      name: config.businessName,
      cardapioUrl: config.cardapioUrl,
      pickupAddress: config.pickupAddress,
      pickupReference: config.pickupReference,
    },
  };

  const recentMessages = await getRecentMessages(job.instanceId, job.remoteJid, config.agentHistoryLimit);
  const history = historyToContents(recentMessages as Array<{ kind: "in" | "out"; content: string }>);
  // O dia que ele queria encerrou e nada foi pago: o código garante que ele fique sabendo.
  const closedDay = storeInfo && !customerOrders.length && !draft.orderId && !saysAlreadyPaid(job.text) && !alreadyToldClosed(recentMessages, new Date())
    ? closedAgreedDay(job.text, recentMessages, draft.scheduledAt, storeInfo, new Date())
    : null;
  if (history.at(-1)?.role !== "user") {
    // O pipeline registra a mensagem antes do turno; este é só um reforço de segurança.
    history.push({ role: "user", parts: [{ text: job.text }] } satisfies AgentContent);
  }

  // Copiado agora, antes de o sistema juntar avisos à fala do cliente.
  const spoken = history.map((content) => ({
    role: content.role === "model" ? "model" as const : "user" as const,
    text: content.parts.map((part) => (typeof part.text === "string" ? part.text : "")).join("\n"),
  }));
  const addressTexts = knownAddressText(spoken);
  const flavorTexts = knownFlavorTexts(spoken);
  deps.knownFlavorTexts = () => flavorTexts && [...flavorTexts, job.text];
  deps.knownAddressTexts = () => [...addressTexts, job.text];

  // Comprovante enviado sem pedido criado pelo bot (pagamento combinado direto): quem confere é a Vizinha.
  if (!draft.orderId && job.text.includes("(parece comprovante de pagamento)")) {
    await handOffToHuman(job, lead, draft, "O cliente enviou um comprovante de pagamento.");
    await send(PROOF_REPLY);
    return;
  }

  // O cliente confirmou o resumo: o código cria o pedido e envia o link/Pix. Não depende de o modelo chamar a ferramenta
  // (ele chegou a dizer "pedido finalizado, instruções enviadas" sem ter gerado nada).
  if (draft.stage === "AWAITING_CONFIRMATION" && draft.summarySentAt && !draft.orderId && isClearConfirmation(job.text, draft.paymentMethod)) {
    const result = await executeTool("finalizar_pedido", {}, deps);
    await logMessage(job.instanceId, job.remoteJid, "tool", "finalizar_pedido", { args: {}, result, auto: true });
    logger.info({ instanceId: job.instanceId, ok: result.ok !== false, erro: result.erro }, "Order confirmation handled by code");
    if (result.ok !== false) {
      await send("Assim que o pagamento for confirmado, eu aviso por aqui. Obrigada! 😊");
      return;
    }
    if (result.tentarNovamente) {
      await send("Tive um probleminha técnico para gerar o pagamento, mas seu pedido está salvo. Me diga *tente novamente* que eu tento de novo. 🙏");
      return;
    }
    // Outro cliente fechou antes e levou o que faltava: o aviso é do código, com o que ainda tem.
    const freshStock = await site.storeInfo(true).then((info) => info.estoque, () => null);
    products = applyStock((await listActiveProducts()) as AgentProduct[], freshStock);
    deps.products = products;
    const lines = parseLines(draft);
    const shortage = stockShortage(products, lines);
    if (shortage.length) {
      await deps.patchDraft({ stage: "COLLECTING", summarySentAt: null });
      await send(stockShortageMessage(shortage, products, lines, draft.customerName));
      return;
    }
    history.at(-1)?.parts.push({ text: `[Sistema] Não foi possível criar o pedido: ${String(result.erro)}. Explique ao cliente e ajuste o necessário.` });
  }

  // Pedido completo e só falta o pagamento: "50", "50% no crédito", "pix" etc. são registrados pelo código,
  // sem depender de o modelo lembrar de chamar a ferramenta (ele chegou a repetir a pergunta em loop).
  const pending = missingFields(draft, products);
  const onlyPaymentMissing = pending.length > 0 && pending.every((field) => /50% ou 100%|forma de pagamento/.test(field));
  // Também vale quando a última fala do bot perguntou sobre pagamento, mesmo que falte outro dado no rascunho.
  const lastBotText = [...history].reverse().find((content) => content.role === "model")?.parts
    // A apresentação e o lembrete citam "pagamento" sem perguntar nada: "50" depois deles são 50 salgados.
    .map((part) => (typeof part.text === "string" ? part.text.replace(/^⚠️.*$/gm, "") : ""))
    .join(" ") ?? "";
  const botAskedPayment = /pagar|pagamento|\bpix\b|cr[eé]dito|d[eé]bito/i.test(lastBotText);
  // Com o pedido já criado, "pix" pode ser troca ou "já paguei no pix": quem entende é o modelo.
  const choice = !draft.orderId && !closedDay && (onlyPaymentMissing || botAskedPayment) ? extractPayment(job.text) : {};
  if (choice.percentual || choice.forma) {
    const args = { ...choice };
    const result = await executeTool("definir_pagamento", args, deps);
    await logMessage(job.instanceId, job.remoteJid, "tool", "definir_pagamento", { args, result, auto: true });
    const stillMissing = (result.faltaPreencher as string[] | undefined) ?? [];
    logger.info(
      { instanceId: job.instanceId, args, ok: result.ok !== false, erro: result.erro, stillMissing },
      "Payment applied from the customer's message",
    );

    // O passo de pagamento é respondido pelo código: não depende de o modelo entender a resposta.
    const paymentReply = await buildPaymentReply(result, stillMissing, args, deps);
    if (paymentReply !== null) {
      for (const text of paymentReply) await send(text);
      return;
    }

    const outcome = result.ok === false
      ? `não foi aceito: ${String(result.erro)}`
      : `registrado. Ainda falta: ${stillMissing.join(", ") || "nada"}`;
    history.at(-1)?.parts.push({
      text: `[Sistema] O pagamento informado pelo cliente nesta mensagem foi ${outcome}. Não repita a pergunta sobre o que já foi registrado.`,
    });
  }

  // Modelo preso em loop (repetindo quase a mesma fala): corta o histórico para ele reler só a mensagem atual.
  if (isRepeatingItself(history)) {
    logger.warn({ instanceId: job.instanceId }, "Agent history is repetitive; sending only the latest customer message");
    const last = history.at(-1);
    history.length = 0;
    history.push({
      role: "user",
      parts: [
        ...(last?.parts ?? [{ text: job.text }]),
        { text: "[Sistema] Suas últimas respostas estavam repetidas. Leia a mensagem do cliente com atenção e use as ferramentas para registrar o que ele pediu." },
      ],
    });
  }

  const deliveryFees = storeInfo ? deliveryFeesFrom(storeInfo) : LOCAL_DELIVERY_FEES;
  const mentioned = mentionedDeliveryArea(job.text, deliveryFees);
  if (mentioned) {
    history.at(-1)?.parts.push({
      text: `[Sistema] ${mentioned.name} ESTÁ na área de entrega (taxa ${mentioned.feeText}). Não diga que não entregamos lá.`,
    });
  }
  const price = priceNotice(job.text, products);
  if (price) history.at(-1)?.parts.push({ text: price });
  const flavors = flavorsNotice(job.text, products);
  if (flavors) history.at(-1)?.parts.push({ text: flavors });
  if (job.quotedText) {
    history.at(-1)?.parts.push({ text: `[Sistema] O cliente respondeu citando esta mensagem da conversa: "${job.quotedText}"` });
  }
  // Montando outro pedido agora? Então o pedido antigo não entra na frente.
  const buildingOrder = () => parseLines(draft).length > 0;
  const aboutExisting = customerOrders.length > 0 && (mentionsExistingOrder(job.text) || /pedido confirmado/i.test(job.quotedText ?? ""));
  const ordersNotice = !buildingOrder() || aboutExisting ? customerOrdersNotice(job.text, customerOrders) : null;
  if (ordersNotice) history.at(-1)?.parts.push({ text: ordersNotice });
  if (closedDay) history.at(-1)?.parts.push({ text: closedDayNotice(closedDay) });
  const paysLater = !hasPaidOrder && willPayLater(job.text);
  // Dias que o cliente citou agora: a situação oficial vai junto, sem depender de o modelo consultar.
  const dateNotice = storeInfo ? calendarNotice(job.text, storeInfo, new Date()) : null;
  if (dateNotice) history.at(-1)?.parts.push({ text: dateNotice });
  // Tudo que torna uma rua "conhecida": a loja, o pedido e o que o cliente ou a Vizinha escreveram.
  const knownAddressTexts = [
    config.pickupAddress,
    config.pickupReference ?? "",
    job.text,
    ...customerOrders.map((order) => `${order.deliveryAddress ?? ""} ${order.deliveryNeighborhood ?? ""}`),
    ...history.filter((content) => content.role === "user").flatMap((content) =>
      content.parts.map((part) => (typeof part.text === "string" ? part.text : ""))),
  ];
  const rejection: { kind: "address" | "delivery" | "invented" | "calendar" | "existing" | "closed" | "unpaid" | "other"; days?: DayStatus[] } = { kind: "other" };

  const model = createGeminiModel(
    buildSystemPrompt({
      businessName: config.businessName,
      cardapioUrl: config.cardapioUrl,
      now: new Date(),
      firstContact,
      storeLine,
      calendar: storeInfo ? calendarLines(storeInfo, new Date()) : [],
      draftSnapshot: describeDraft(draft, products),
      draftExpired: Boolean(options.draftExpired),
      facts: buildFacts({
        products,
        deliveryFees,
        pickupAddress: config.pickupAddress,
        pickupReference: config.pickupReference,
      }),
    }),
  );

  // Valores em reais que o modelo pode citar: cardápio, taxas de entrega, retratos do pedido e
  // resultados das ferramentas. Qualquer outro valor é invenção e a resposta é barrada.
  const allowedMoney = catalogMoney(products);
  for (const value of spokenMoney(job.text, products)) allowedMoney.add(value);
  for (const area of deliveryFees) allowedMoney.add(Number(area.fee.toFixed(2)));
  for (const order of customerOrders) allowedMoney.add(Number(order.total.toFixed(2)));

  try {
    const result = await runAgentLoop({
      model,
      history,
      runTool: async (name, args) => {
        const result = await executeTool(name, args, deps);
        addMoneyFromToolResult(allowedMoney, result);
        await logMessage(job.instanceId, job.remoteJid, "tool", name, { args, result });
        return result;
      },
      verifyReply: (reply, toolCalls) => {
        // O pagamento já saiu pelo código e esta fala não será enviada: nada a conferir.
        if (toolCalls.some((call) => call.result.pagamentoEnviado === true)) return null;
        if (writesPixKey(reply)) {
          logger.warn({ instanceId: job.instanceId }, "Agent wrote a Pix key by itself; asking for a rewrite");
          return "[Aviso do sistema] Você escreveu uma chave ou código Pix. Você NÃO tem chave Pix: isso é inventado e o cliente pagaria à pessoa errada. Reescreva sem chave nem código. Se o pedido já foi criado, chame definir_pagamento com pix, que envia o código certo; se não, diga que o código sai depois que ele confirmar o resumo.";
        }
        rejection.kind = "other";
        const draftTexts = [draft.deliveryStreet ?? "", draft.deliveryNeighborhood ?? "", draft.deliveryReference ?? ""];
        const streets = findUnknownStreets(reply, [...knownAddressTexts, ...draftTexts]);
        if (streets.length) {
          rejection.kind = "address";
          logger.warn({ instanceId: job.instanceId, streets }, "Agent reply quoted an unknown street; asking for a rewrite");
          return `[Aviso do sistema] Você citou um endereço que não existe nos dados (${streets.join("; ")}). O único endereço de retirada é: ${config.pickupAddress}. Reescreva sem inventar.`;
        }
        if (mentioned && deniesDelivery(reply)) {
          rejection.kind = "delivery";
          return `[Aviso do sistema] Nós ENTREGAMOS em ${mentioned.name} (taxa ${mentioned.feeText}). Reescreva a resposta.`;
        }
        const contradictions = storeInfo ? findCalendarContradictions(reply, storeInfo, new Date(), customerOrders.map((order) => order.scheduledAt.slice(0, 10))) : [];
        if (storeInfo && contradictions.length) {
          rejection.kind = "calendar";
          rejection.days = contradictions.flatMap((item) => item.statuses);
          logger.warn({ instanceId: job.instanceId, contradictions: contradictions.map((item) => item.sentence) }, "Agent reply contradicts the calendar; asking for a rewrite");
          return contradictionNotice(contradictions, storeInfo, new Date());
        }
        const invented = findInventedClaims(reply, {
          hasPromotion: products.some((product) => product.emPromocao && Number(product.descontoPercentual) > 0),
          hasSpecialDates: Boolean(storeInfo?.specialDates?.length),
        });
        if (invented.length) {
          rejection.kind = "invented";
          logger.warn({ instanceId: job.instanceId, invented }, "Agent reply invented an offer or special schedule; asking for a rewrite");
          return "[Aviso do sistema] Você afirmou algo que não está nos dados da loja (" + invented.map((sentence) => `"${sentence}"`).join("; ") + "). Não existe promoção, desconto, brinde, oferta, feriado nem horário especial a menos que esteja em DADOS DA LOJA ou numa ferramenta. Reescreva a resposta só com fatos confirmados; se não souber, diga que não tem essa informação.";
        }
        const called = (name: string) => toolCalls.some((call) => call.name === name && call.result.ok !== false);
        if (closedDay && !called("chamar_humano") && !tellsClosed(reply)) {
          rejection.kind = "closed";
          logger.warn({ instanceId: job.instanceId }, "Agent went on with a day that is closed for orders; asking for a rewrite");
          return closedDayNotice(closedDay).replace("[Sistema]", "[Aviso do sistema]");
        }
        if (claimsTalkedToOwner(reply)) {
          rejection.kind = "unpaid";
          return "[Aviso do sistema] Você disse que falou com a Vizinha, mas não falou. Reescreva sem isso; se ela precisa decidir algo, chame chamar_humano.";
        }
        if (!hasPaidOrder && claimsBooked(reply)) {
          rejection.kind = "unpaid";
          logger.warn({ instanceId: job.instanceId }, "Agent treated an unpaid order as booked; asking for a rewrite");
          return "[Aviso do sistema] Você disse que a encomenda está anotada ou garantida, mas nada foi pago. Ela só é confirmada com o pagamento. Reescreva sem afirmar isso e diga o que falta para pagar.";
        }
        if (aboutExisting && !buildingOrder() && !called("chamar_humano") && asksForNewOrder(reply)) {
          rejection.kind = "existing";
          logger.warn({ instanceId: job.instanceId }, "Agent tried to sell again to a customer who already ordered; asking for a rewrite");
          return `[Aviso do sistema] O cliente JÁ FEZ o pedido: ${orderLines(customerOrders).join(" / ")}. Não pergunte o que ele quer pedir, nem dia, horário ou pagamento. Se ele quer mudar algo (veja a conversa), chame chamar_humano com a mudança; se não, confirme que o pedido está anotado e pergunte se quer mudar algo nele.`;
        }
        if (customerOrders.length && !buildingOrder() && !draft.orderId && claimsOrderChange(reply)) {
          rejection.kind = "existing";
          logger.warn({ instanceId: job.instanceId }, "Agent claimed it changed an existing order; asking for a rewrite");
          return "[Aviso do sistema] Você disse que mudou o pedido já feito, mas nada foi mudado: só a Vizinha altera. Chame chamar_humano com a mudança e diga ao cliente que a Vizinha confirma por aqui.";
        }
        const claimsOrderDone = /(pedido (j[aá] )?(foi |est[aá] )?(finalizado|criado|confirmado|registrado)|instru[cç][oõ]es (de|para o) pagamento (j[aá] )?foram enviadas|link de pagamento (j[aá] )?(foi enviado|est[aá] acima))/i.test(reply);
        const orderCreated = Boolean(draft.orderId) || (customerOrders.length > 0 && !buildingOrder()) || toolCalls.some((call) => call.name === "finalizar_pedido" && call.result.ok !== false);
        if (claimsOrderDone && !orderCreated) {
          logger.warn({ instanceId: job.instanceId }, "Agent claimed the order was finalized without creating it; asking for a rewrite");
          return "[Aviso do sistema] Você disse que o pedido foi finalizado, mas nenhum pedido foi criado e nenhum pagamento foi enviado. Não afirme isso. Se o cliente confirmou o resumo, chame finalizar_pedido; senão, diga o que ainda falta.";
        }
        const paymentSent = toolCalls.some((call) => call.name === "definir_pagamento" && call.result.ok === true);
        if (draft.orderId && !paymentSent && claimsPaymentChange(reply)) {
          logger.warn({ instanceId: job.instanceId }, "Agent claimed a payment change that did not happen; asking for a rewrite");
          return "[Aviso do sistema] Você disse que trocou o pagamento, mas nada foi trocado. Chame definir_pagamento com a forma que o cliente quer; se ela não funcionar, não diga que trocou e chame chamar_humano.";
        }
        const known = new Set(allowedMoney);
        addMoneyFromToolResult(known, describeDraft(draft, products));
        const unverified = findUnverifiedMoney(reply, known);
        if (unverified.length === 0) return null;
        logger.warn({ instanceId: job.instanceId, unverified }, "Agent reply quoted unverified prices; asking for a rewrite");
        return buildCorrectionNotice(unverified);
      },
    });

    logger.info(
      {
        instanceId: job.instanceId,
        remoteJid: job.remoteJid,
        tools: result.toolCalls.map((call) => `${call.name}:${call.result.ok === false ? "erro" : "ok"}`),
        rounds: result.rounds,
      },
      "Agent turn finished"
    );

    // Chegou mensagem enquanto o modelo pensava e nada foi enviado: responde tudo junto, em vez de duas vezes.
    if (sentCount === 0 && options.hasNewer?.() && !result.toolCalls.some((call) => ["chamar_humano", "cancelar_pedido", "finalizar_pedido"].includes(call.name))) {
      return "refazer";
    }

    if (result.exceededRounds) {
      await logMessage(job.instanceId, job.remoteJid, "event", "O agente passou do limite de rodadas de ferramentas");
      await handOffToHuman(job, lead, draft, "O assistente não conseguiu concluir o atendimento sozinho.");
      await send("Vou chamar a Vizinha para te ajudar com isso, ela continua por aqui em breve. 🙏");
      return;
    }

    // Insistiu no erro de endereço ou de entrega: o código responde com o dado certo.
    if (result.blocked && rejection.kind === "address") {
      afterReply.length = 0;
      await send(`Nosso endereço de retirada é: *${[config.pickupAddress, config.pickupReference].filter(Boolean).join(" — ")}*.`);
      return;
    }
    if (result.blocked && rejection.kind === "delivery" && mentioned) {
      afterReply.length = 0;
      await send(`Entregamos em ${mentioned.name} sim! A taxa é *${mentioned.feeText}*. Qual a rua e o número?`);
      return;
    }

    if (result.blocked && rejection.kind === "existing") {
      await logMessage(job.instanceId, job.remoteJid, "event", "Resposta barrada: ignorava o pedido que o cliente já fez");
      afterReply.length = 0;
      await send(existingOrderReply(customerOrders));
      return;
    }

    if (result.blocked && (rejection.kind === "closed" || rejection.kind === "unpaid")) {
      await logMessage(job.instanceId, job.remoteJid, "event", "Resposta barrada: tratava como certa uma encomenda sem pagamento");
      afterReply.length = 0;
      await send(closedDay && storeInfo ? closedDayReply(closedDay, storeInfo, new Date()) : hasPaidOrder ? existingOrderReply(customerOrders) : NOT_BOOKED_REPLY);
      return;
    }

    if (result.blocked && rejection.kind === "calendar" && storeInfo) {
      await logMessage(job.instanceId, job.remoteJid, "event", "Resposta barrada: contrariava a agenda da loja");
      afterReply.length = 0;
      const now = new Date();
      const asked = mentionedDates(job.text, now, { weekdays: true }).flat().map((date) => dayStatus(storeInfo, date, now));
      await send(calendarReply(asked.length ? asked : rejection.days ?? [], storeInfo, now));
      return;
    }

    if (result.blocked && rejection.kind === "invented") {
      await logMessage(job.instanceId, job.remoteJid, "event", "Resposta barrada: inventava oferta, promoção ou horário especial");
      afterReply.length = 0;
      await send(UNVERIFIED_REPLY);
      return;
    }

    if (result.blocked) {
      await logMessage(job.instanceId, job.remoteJid, "event", "Resposta barrada: citava valores que não vieram do cardápio");
      afterReply.length = 0;
      await send("Um instante! Vou te mostrar o nosso cardápio certinho. 😊");
      await send(buildMenuMessage(products, deps.business));
      return;
    }

    // Pedido já criado e o novo pagamento saiu pelo código: a fala do modelo só repetiria, e já inventou um código Pix.
    const paymentResent = result.toolCalls.some((call) => call.result.pagamentoEnviado === true);
    const reply = paymentResent ? "" : sanitizeReply(result.reply);
    if (reply) {
      const remind = paysLater && !closedDay && !explainsPaymentRule(reply);
      await send(remind ? `${reply}\n\n${PAY_LATER_REMINDER}` : reply);
    }

    // Primeiro contato: o cardápio sempre sai pelo código, mesmo que o modelo não peça.
    if (needsMenuAfterReply(firstContact && customerOrders.length === 0, result.toolCalls.map((call) => call.name))) {
      afterReply.push(buildMenuMessage(products, deps.business));
    }
    for (const message of afterReply) await send(message);

    // Pedido completo e o modelo não mostrou o resumo: o código mostra, para o cliente só dizer "sim".
    const changedOrder = result.toolCalls.some((call) => call.result.ok === true && Array.isArray(call.result.faltaPreencher));
    if (changedOrder && !draft.orderId && draft.stage === "COLLECTING" && missingFields(draft, products).length === 0) {
      const summary = await executeTool("ver_resumo", {}, deps);
      await logMessage(job.instanceId, job.remoteJid, "tool", "ver_resumo", { args: {}, result: summary, auto: true });
      if (summary.ok === false && !summary.tentarNovamente) await send(`Só um detalhe antes de fechar: ${String(summary.erro)}`);
    }

    if (!reply && sentCount === 0) {
      await send(CONFUSED_REPLY);
    }
  } catch (error) {
    logger.error({ error, instanceId: job.instanceId, remoteJid: job.remoteJid }, "Agent turn failed");
    await logMessage(job.instanceId, job.remoteJid, "event", `Falha do agente: ${error instanceof Error ? error.message : String(error)}`);
    if (sentCount === 0) await send(FALLBACK_REPLY);

    // Avisa a Vizinha (no máximo a cada 30 min por cliente): a resposta prometeu que ela vai atender.
    if (Date.now() - (lastOwnerFailureAlertAt.get(job.remoteJid) ?? 0) > OWNER_FAILURE_ALERT_COOLDOWN_MS) {
      lastOwnerFailureAlertAt.set(job.remoteJid, Date.now());
      await instanceManager
        .sendText(
          job.instanceId,
          config.ownerApprovalNumber,
          `⚠️ O assistente de pedidos teve um erro ao atender ${customerLabel(job, lead, draft)}. Confira a conversa no painel.`
        )
        .catch(() => undefined);
    }
  }
}
