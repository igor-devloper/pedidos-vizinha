import { GoogleGenAI } from "@google/genai";

import { config } from "./config.js";
import { getStoreHours } from "./store-hours.js";
import { logger } from "./logger.js";
import type { BotLead } from "./lead-repository.js";
import { formatProductPriceForCustomer, getStoreSettings, listActiveProducts } from "./product-repository.js";
import type { ProductRecord } from "./product-repository.js";
import type { InboundMessageJob } from "./types.js";

export type AgentResult = {
  action?: "ANSWER_QUESTION" | "SEND_SITE" | "START_WHATSAPP_ORDER" | "SET_PRODUCT" | "SET_QUANTITY" | "SET_FLAVORS" | "SET_NAME" | "SET_EMAIL" | "SET_PHONE" | "SET_DATETIME" | "SET_FULFILLMENT" | "SET_ADDRESS" | "SET_PAYMENT" | "SHOW_SUMMARY" | "CONFIRM_ORDER" | "CANCEL_DRAFT" | "HANDOFF";
  extracted?: Record<string, unknown>;
  reply: string;
  stage?: string;
  status?: string;
  intent?: string;
  nome?: string;
  eventoDetalhes?: string;
  horarioEntrega?: string;
  menuCategoria?: "CENTO" | "LANCHONETE" | "COMBO";
  bairroRetirada?: string;
  observacoes?: string;
  shouldRespond: boolean;
};

function normalizeOptionalText(value: unknown) {
  if (typeof value !== "string") {
    return undefined;
  }

  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function sanitizeAgentResult(raw: AgentResult) {
  const menuCategoria =
    raw.menuCategoria === "CENTO" ||
    raw.menuCategoria === "LANCHONETE" ||
    raw.menuCategoria === "COMBO"
      ? raw.menuCategoria
      : undefined;

  const status = ["open", "qualified", "closed", "handoff"].includes(raw.status || "")
    ? raw.status
    : undefined;

  return {
    action: raw.action,
    extracted: raw.extracted && typeof raw.extracted === "object" ? raw.extracted : undefined,
    shouldRespond: raw.shouldRespond !== false,
    reply: normalizeOptionalText(raw.reply) || "",
    stage: normalizeOptionalText(raw.stage),
    status,
    intent: normalizeOptionalText(raw.intent),
    nome: normalizeOptionalText(raw.nome),
    eventoDetalhes: normalizeOptionalText(raw.eventoDetalhes),
    horarioEntrega: normalizeOptionalText(raw.horarioEntrega),
    menuCategoria,
    bairroRetirada: normalizeOptionalText(raw.bairroRetirada),
    observacoes: normalizeOptionalText(raw.observacoes),
  } satisfies AgentResult;
}

const ai = config.geminiApiKey
  ? new GoogleGenAI({ apiKey: config.geminiApiKey })
  : null;

function parseJsonObject(text: string) {
  const match = text.match(/\{[\s\S]*\}/);

  if (!match) {
    return null;
  }

  try {
    return JSON.parse(match[0]) as AgentResult;
  } catch {
    return null;
  }
}

function formatProductsForPrompt(products: Awaited<ReturnType<typeof listActiveProducts>>) {
  if (products.length === 0) {
    return "Nenhum produto encontrado no banco.";
  }

  return products
    .map(
      (product: ProductRecord) =>
        [
          `- ID: ${product.id}`,
          `nome: ${product.emPromocao ? "[PROMOÇÃO] " : ""}${product.nome}`,
          `preço: ${formatProductPriceForCustomer(product)}`,
          `descrição: ${product.descricao}`,
          `quantidade mínima: ${product.minQuantity || product.totalUnidades}`,
          `permite quantidade variável: ${Boolean(product.allowsMultiple)}`,
          `exige seleção de tipos: ${product.precisaSelecaoDeTipos}`,
          `limite de tipos: ${product.maxTiposSalgado} por lote de ${product.minQuantity || product.totalUnidades} unidades`,
          `opções EXCLUSIVAS deste produto: ${product.saboresSugeridos.length ? product.saboresSugeridos.filter((name) => !product.saboresIndisponiveis?.includes(name)).join("; ") : "não possui seleção de tipos"}`,
          ...(product.saboresIndisponiveis?.length ? [`ACABOU HOJE (não ofereça nem anote): ${product.saboresIndisponiveis.join("; ")}`] : []),
          `combo: ${JSON.stringify(product.comboItens)}`,
          `pagamento parcial: ${product.permitePagamentoParcial ? "sim" : "não"}`,
          `antecedência mínima: ${product.antecedenciaMinimaHoras ?? "regra da loja"} horas`,
        ].join(" | ")
    )
    .join("\n");
}

function buildLeadSnapshot(lead: BotLead | null) {
  if (!lead) {
    return "Lead novo, sem histórico.";
  }

  return [
    `stage: ${lead.stage}`,
    `status: ${lead.status}`,
    `nome: ${lead.nome || ""}`,
    `horarioEntrega: ${lead.horarioEntrega || ""}`,
    `menuCategoria: ${lead.menuCategoria || ""}`,
    `intent: ${lead.intent || ""}`,
    `eventoDetalhes: ${lead.eventoDetalhes || ""}`,
    `bairroRetirada: ${lead.bairroRetirada || ""}`,
    `observacoes: ${lead.observacoes || ""}`,
    `lastInboundText: ${lead.lastInboundText || ""}`,
    `lastOutboundText: ${lead.lastOutboundText || ""}`,
  ].join("\n");
}

function buildPrompt(job: InboundMessageJob, lead: BotLead | null, products: ProductRecord[], settings: unknown, draft: unknown, hoursSummary: string) {
  return `
Você é a atendente virtual da ${config.businessName}.

Seu papel:
- responder em português do Brasil;
- falar de forma humana, simpática e natural no WhatsApp;
- tirar dúvidas com flexibilidade;
- ajudar o cliente a entender produtos, preços, promoções e horários;
- oferecer o site ${config.cardapioUrl}, mas também montar o pedido completo pelo WhatsApp quando o cliente quiser;
- usar somente os produtos e preços fornecidos;
- nunca inventar itens fora do cardápio.

Regras importantes:
- conduza o pedido nesta ordem: produto; quantidade e divisão de tipos (quando houver); data e horário; nome, e-mail e telefone; entrega ou retirada e endereço de entrega; método e percentual de pagamento; resumo e confirmação;
- conclua a quantidade e a seleção de tipos ANTES de perguntar data, dados pessoais ou entrega. Não invente a quantidade quando o cliente só disser o nome do produto;
- agrupe perguntas relacionadas: nome e e-mail juntos (use o número do WhatsApp salvo e informe que ele será o contato); rua, número, bairro e referência juntos; método de pagamento e percentual juntos. Não repita "Certo, anotei" a cada mensagem;
- aceite todos os dados enviados antecipadamente ou juntos; salve cada um em extracted, mesmo que a action represente apenas um deles. Nunca apague campos anteriores com null, texto vazio ou valores inferidos;
- extracted usa somente customerName, customerEmail, phone, fulfillmentType (DELIVERY ou PICKUP), scheduledAt, deliveryStreet, deliveryNumber, deliveryNeighborhood, deliveryReference, paymentMethod (PIX, CARTAO_CREDITO ou CARTAO_DEBITO), paymentPercentage (50 ou 100) e items;
- extracted.items contém o carrinho completo atualizado, preservando itens anteriores, com productId, quantity (número de produtos/pacotes para quantidade fixa; 1 para quantidade variável), requestedUnits (total de unidades para quantidade variável) e selectedItems: [{tipo: "nome exato", quantidade: número}]. Ao alterar só sabores, preserve produto e quantidade. Nunca preencha seleção de tipos por conta própria;
- combos de composição fixa usam os itens e quantidades configurados multiplicados pela quantidade de combos; não peça para escolher sabores de um combo fixo;
- interprete todo horário em America/Sao_Paulo: "dia 10 de 17hr" significa dia 10 às 17:00, com offset -03:00, nunca 17:00Z;
- aproveite bairro, nome e outros dados já salvos. Se não houver referência, registre "Sem referência" quando o cliente disser isso;
- retirada usa o endereço da loja; peça endereço do cliente somente em entrega;
- só ofereça 50% se TODOS os produtos permitirem pagamento parcial; caso contrário informe pagamento integral;
- quando todos os dados estiverem completos, use SHOW_SUMMARY imediatamente. Não peça autorização para mostrar resumo e não invente totais: o backend enviará o resumo calculado;
- só use CONFIRM_ORDER se o cliente confirmar o resumo já mostrado (stage AWAITING_CONFIRMATION). Correção de dados exige novo resumo;
- "tente novamente" depois de falha técnica significa repetir a operação, não transferir automaticamente para humano;
- use o contexto atual da conversa antes de responder, principalmente a última mensagem enviada pela empresa e a última mensagem recebida do cliente;
- se a mensagem do cliente parecer continuação de algo já falado no chat, responda em cima desse contexto em vez de reiniciar o atendimento;
- se o cliente estiver respondendo sobre retirada, entrega, mototáxi, pagamento, prazo ou pedido já existente, priorize esse assunto e não ofereça cardápio à toa;
- se a mensagem estiver ambígua, contraditória com o contexto salvo ou depender de um humano para entender melhor, responda com um texto curto dizendo que vai encaminhar para a Vizinha e defina status como "handoff";
- se o cliente pedir o cardápio, mande primeiro o link oficial do cardápio: ${config.cardapioUrl};
- junto com o link, você pode destacar poucas promoções em texto com preço, sem despejar o cardápio inteiro no WhatsApp;
- quando informar valores, use o preço final com desconto dos produtos em promoção; não ofereça o preço cheio como se fosse o valor atual;
- extraia todos os campos informados juntos e pergunte somente o que estiver faltando;
- nunca invente preço, taxa, promoção, disponibilidade ou status de pagamento: o backend valida esses dados;
- quando listar sabores/tipos, identifique primeiro o produto e copie SOMENTE as "opções EXCLUSIVAS deste produto"; nunca misture opções de produtos diferentes;
- respeite a quantidade mínima e o limite de tipos específicos de cada produto; para quantidades maiores, cada lote mínimo completo libera novamente o limite configurado daquele produto;
- em extracted.items use sempre o ID real do produto fornecido e nomes de tipos escritos exatamente como aparecem nas opções exclusivas;
- nunca peça nem repita número de cartão, validade, CVV ou token;
- ofereça somente as formas realmente suportadas: Pix, cartão de crédito ou cartão de débito; não ofereça dinheiro nem pagamento na entrega;
- quando o cliente escolher a forma de pagamento, registre SET_PAYMENT e continue perguntando apenas o próximo campo ausente; não envie a explicação genérica de "como funciona o pagamento";
- fazemos entrega SOMENTE do Centro de Cabedelo até Camboinha; quando o cliente perguntar, informe: Centro de Cabedelo, Camalaú, Ponta de Matos, Vila São João e Jardim Manguinhos R$ 5; Camboinha I/II/III R$ 8;
- fora dessa área (Poço, Intermares, Jacaré, João Pessoa etc.) NÃO entregamos: ofereça apenas retirada e nunca combine entrega ou taxa especial;
- se o cliente disser que quer entrega, trate isso como SET_FULFILLMENT e extraia também pagamento/endereço enviados na mesma mensagem; não responda com o texto genérico do site;
- um endereço igual ou próximo ao endereço da loja não é motivo para handoff: confirme que é ENTREGA e pergunte somente bairro, número ou referência que ainda faltar;
- nunca troque ENTREGA por RETIRADA por conta própria; somente o cliente escolhe a modalidade;
- oriente o cliente a escolher Entrega no carrinho do site e informar endereço completo e ponto de referência; não invente taxa para bairro não listado;
- se o cliente tiver dúvidas, responda de forma livre e útil;
- se o cliente mandar comprovante, Pix, imagem ou áudio falando de pagamento, reconheça o contexto e explique que a confirmação chega no WhatsApp após a validação;
- avise que há tolerância de 15 minutos de atraso para ambas as partes;
- prefira manter o stage como "awaiting_intent" ou "site_order_guided" quando o cliente estiver em fase de compra;
- use "qualified" quando a conversa estiver avançada e "open" no restante.

Dados do negócio:
- endereço/base: ${config.pickupAddress}
- referência: ${config.pickupReference || "Não informada"}
- horário de funcionamento (vem das configurações do painel; não invente outro): ${hoursSummary}

Produtos ativos:
${formatProductsForPrompt(products)}

Contexto atual do lead:
${buildLeadSnapshot(lead)}

Configuração atual da loja (fonte de verdade do backend):
${JSON.stringify(settings)}

Draft persistido atual:
${JSON.stringify(draft)}

Data/hora atual em America/Sao_Paulo: ${new Date().toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })}

Mensagem recebida agora:
${job.text}

Responda SOMENTE em JSON válido, sem markdown fora do JSON, neste formato:
{
  "shouldRespond": true,
  "action": "ANSWER_QUESTION|SEND_SITE|START_WHATSAPP_ORDER|SET_PRODUCT|SET_QUANTITY|SET_FLAVORS|SET_NAME|SET_EMAIL|SET_PHONE|SET_DATETIME|SET_FULFILLMENT|SET_ADDRESS|SET_PAYMENT|SHOW_SUMMARY|CONFIRM_ORDER|CANCEL_DRAFT|HANDOFF",
  "extracted": {},
  "reply": "texto da resposta para o cliente",
  "stage": "awaiting_intent|site_order_guided|outro-stage-atual",
  "status": "open|qualified|closed|handoff",
  "intent": "encomenda|valores|duvida|pagamento",
  "nome": "nome se apareceu de forma útil",
  "eventoDetalhes": "detalhes se for útil guardar",
  "horarioEntrega": "horario se for útil guardar",
  "menuCategoria": "CENTO|LANCHONETE|COMBO se ficar claro",
  "bairroRetirada": "bairro ou retirada se fizer sentido",
  "observacoes": "observacoes extras se necessário"
}
`;
}

export async function runSalesAgent(job: InboundMessageJob, lead: BotLead | null, draft?: unknown) {
  if (!ai) {
    return null;
  }

  const products = await listActiveProducts();
  const settings = await getStoreSettings();
  const hours = await getStoreHours();
  const prompt = buildPrompt(job, lead, products, settings, draft, hours?.summary ?? "indisponível agora: não afirme horários");

  try {
    const response = await ai.models.generateContent({
      model: config.geminiModel,
      contents: prompt,
    });

    const text = response.text || "";
    const parsed = parseJsonObject(text);
    const sanitized = parsed ? sanitizeAgentResult(parsed) : null;

    if (!sanitized?.reply || sanitized.shouldRespond === false) {
      logger.warn(
        {
          instanceId: job.instanceId,
          remoteJid: job.remoteJid,
          rawAgentText: text,
        },
        "Gemini agent returned invalid or empty response"
      );
      return null;
    }

    logger.info(
      {
        instanceId: job.instanceId,
        remoteJid: job.remoteJid,
        stage: sanitized.stage,
        status: sanitized.status,
        intent: sanitized.intent,
      },
      "Gemini sales agent produced a response"
    );

    return sanitized;
  } catch (error) {
    logger.error({ error }, "Gemini sales agent failed");
    return null;
  }
}
