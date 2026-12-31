import {
  availableFlavors,
  describeCart,
  describeRule,
  finalUnitPrice,
  isSellable,
  findProduct,
  lotSize,
  maxTypesFor,
  removeLine,
  setLine,
  usesUnits,
  type AgentProduct,
  type SetLineArgs,
} from "./cart.js";
import { flavorsInMessage, QUANTITY_KINDS, unitsFromCento, type QuantityKind } from "./cento.js";
import { calendarLines, dayStatus, describeOpenDays, hasCalendar, nextOpenDays, todayOf } from "./calendar.js";
import {
  addDays,
  describeLocalDate,
  parseTime,
  PERIOD_WINDOWS,
  resolveDate,
  toInstant,
} from "./dates.js";
import { joinNames } from "../flavor-availability.js";
import { keepSpokenAddress } from "./address-check.js";
import { inventedFlavors } from "./flavor-check.js";
import { checkDeliveryArea, deliveryFeesFrom, LOCAL_DELIVERY_FEES } from "./delivery-area.js";
import { resolveFlavors, stripAccents } from "./name-matching.js";
import { precoCurto, priceForUnits, reais, spokenPrices } from "./preco.js";
import type { SiteApi } from "./site-api.js";
import { describeDraft, formatScheduledAt, missingFields, parseLines, type DraftState } from "./state.js";

// Ferramentas do agente. O modelo só altera o pedido por aqui, e cada ferramenta valida em código.
// Em caso de erro devolvem { ok: false, erro, sugestoes } para o agente reformular com o cliente.

export type ToolResult = Record<string, unknown>;

export type ToolDeps = {
  products: AgentProduct[];
  getDraft(): DraftState;
  patchDraft(patch: Record<string, unknown>): Promise<DraftState>;
  resetDraft(): Promise<DraftState>;
  api: SiteApi;
  /** Mensagem direta ao cliente (resumo, Pix...), enviada na hora e registrada no histórico. */
  send(text: string): Promise<void>;
  /** Mensagem direta enviada DEPOIS da resposta do modelo (ex.: o cardápio, que segue a saudação). */
  sendAfterReply?(text: string): void;
  notifyOwner(text: string): Promise<void>;
  handoff(reason: string): Promise<void>;
  lastCustomerText(): string;
  /** Tudo que o cliente (ou a Vizinha) já escreveu na conversa: endereço fora daqui é invenção do modelo. */
  knownAddressTexts?(): string[];
  /** Onde um sabor conta como pedido pelo cliente; null = ele deixou a escolha com a loja. */
  knownFlavorTexts?(): string[] | null;
  now(): Date;
  business: { name: string; cardapioUrl: string; pickupAddress: string; pickupReference?: string };
};

const money = (value: number) => value.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const feeText = (value: number) => (value > 0 ? money(value) : "Grátis");
const norm = (value: string) => stripAccents(value).toLowerCase().trim();
const normalizeCity = norm;
const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");

function toInt(value: unknown) {
  if (value === undefined || value === null || value === "") return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.round(parsed) : NaN;
}

const PAYMENT_METHODS = ["PIX", "CARTAO_CREDITO", "CARTAO_DEBITO"] as const;

function parsePaymentMethod(value: unknown) {
  const word = norm(text(value)).replace(/[^a-z]/g, "");
  if (!word) return undefined;
  if (word.includes("pix")) return "PIX";
  if (word.includes("debito")) return "CARTAO_DEBITO";
  if (word.includes("credito")) return "CARTAO_CREDITO";
  if (word.includes("cartao")) return "AMBIGUOUS";
  return null;
}

const AFFIRMATIVE = /^((show|top|massa|beleza|blz|ok|okay|entao|então)\s+)*(show|top|massa|joia|bacana|de acordo|manda ver|pode gerar|pode fechar|pode finalizar|gera|gere|fecha|sim|s|ss|simm+|pode|pode sim|pode ser|pode confirmar|confirmo|confirmado|confirma|confirmar|isso|isso mesmo|isso ai|ok|okay|okey|certo|certinho|correto|fechado|fechou|perfeito|otimo|beleza|blz|bora|vamos|positivo|tudo certo|ta certo|esta certo|ta bom|esta bom|quero|uhum|aham|claro|com certeza|tente novamente|tenta novamente|tentar novamente)\b/;
const HESITATION = /\b(mas|porem|so que|trocar|troca|mudar|muda|mude|alterar|altera|errado|errada|espera|aguarda|calma|nao)\b/;

// "Sim" que vem com outra coisa junto ("pode ser às 17h?", "coloca mais 10"): primeiro ajusta, depois confirma de novo.
const CHANGE_REQUEST = /\b(amanha|hoje|horario|hrs?|horas?|dia|manha|tarde|noite|cedo|meio dia|segunda|terca|quarta|quinta|sexta|sabado|domingo|acrescent\w*|adicion\w*|coloc\w*|bota\w*|inclu\w*|aument\w*|diminu\w*|tir(a|ar|e|em)|entreg\w*|retir\w*|endereco|rua|bairro|cartao|credito|debito|outr[oa]s?|vez de|lugar de|queria|gostaria|prefiro|tambem|faltou|cancel\w*|desist\w*)\b/;

/** O cliente confirmou claramente? Trava extra contra o modelo finalizar sozinho. */
export function isClearConfirmation(input: string, paymentMethod?: string | null) {
  // Repetir a forma de pagamento que já está no resumo ("cartão, sim") não é mudança.
  const known = paymentMethod === "PIX" ? "pix" : paymentMethod === "CARTAO_CREDITO" ? "cartao( de credito)?|credito" : paymentMethod === "CARTAO_DEBITO" ? "cartao( de debito)?|debito" : null;
  const message = known ? norm(input).replace(new RegExp(`\\b((no|na|em|com) )?(${known})\\b`, "g"), " ") : input;
  const cleaned = norm(message).replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim();
  if (!AFFIRMATIVE.test(cleaned) || HESITATION.test(cleaned)) return false;
  if (message.includes("?")) return false;
  const rest = norm(message).replace(/\b(bom dia|boa tarde|boa noite)\b/g, " ").replace(/\b(50|100)\s*%/g, " ");
  return !/\d/.test(rest) && !CHANGE_REQUEST.test(rest);
}

export function buildMenuMessage(products: AgentProduct[], business: ToolDeps["business"]) {
  // Só o que dá para vender: o que acabou não entra.
  const blocks = products.filter(isSellable).map((product) => {
    const price = finalUnitPrice(product);
    const original = Number(product.preco);
    const promo = product.emPromocao && price < original;
    const lot = lotSize(product);
    const lines = [`🥟 *${product.nome}*`];
    const prices = spokenPrices(product);
    if (prices.length) {
      const [main, ...others] = prices;
      const before = promo ? ` (de ${precoCurto(Number(((original * main.units) / product.totalUnidades).toFixed(2)))})` : "";
      lines.push(`💰 *${precoCurto(main.price)}* ${main.text}${before}`);
      if (lot < 100) lines.push(`✅ Aceitamos a partir de *${lot} unidades* (${precoCurto(priceForUnits(product, lot))})`);
      else if (!others.length) lines.push(`✅ A partir de *${lot} unidades*`);
    } else {
      lines.push(`💰 *${precoCurto(price)}*${usesUnits(product) ? ` a cada ${product.totalUnidades} unidades` : ` (${product.totalUnidades} unidades)`}${promo ? ` (de ${precoCurto(original)})` : ""}`);
      if (usesUnits(product)) lines.push(`✅ A partir de *${lot} unidades*`);
    }
    if (String(product.categoria) === "COMBO") return lines.join("\n");
    const rule = describeRule(product);
    if (rule) lines.push(`🎨 ${rule}${usesUnits(product) && lot < 100 ? ` No cento, até ${maxTypesFor(product, { requestedUnits: 100, quantity: 1 })}.` : ""}`);
    const flavors = product.precisaSelecaoDeTipos ? availableFlavors(product) : [];
    if (flavors.length) {
      lines.push("", flavors.some((item) => item.livre !== null) ? "😋 *Temos agora:*" : "😋 *Sabores:*");
      lines.push(...flavors.map((item) => `• ${item.nome}${item.livre === null ? "" : ` (${item.livre} disponíveis)`}`));
    }
    return lines.join("\n");
  });

  return [
    `💜 *Cardápio da ${business.name}* 💜`,
    ...(blocks.length ? blocks : ["Me conta o que você procura e para quando, que eu vejo com a Vizinha para você. 😊"]),
    `📸 Veja as fotos: ${business.cardapioUrl}`,
    ...(blocks.length ? ["Qual vai ser? Me diz os sabores e a quantidade que eu monto tudo para você! 😍"] : []),
  ].join("\n\n");
}

export const TOOL_DECLARATIONS = [
  {
    name: "enviar_cardapio",
    description:
      "Envia ao cliente a mensagem oficial do cardápio (produtos, preços, mínimos e sabores), montada pelo sistema. É a ÚNICA forma de mostrar o cardápio: você nunca escreve a lista de produtos ou preços. Use quando o cliente pedir o cardápio/preços e no primeiro contato. A mensagem sai logo depois da sua.",
  },
  {
    name: "ver_cardapio",
    description:
      "Consulta (sem enviar nada) os produtos ativos, preços, promoções, mínimos, sabores permitidos e regras. Use para responder dúvidas. Nunca afirme preço, sabor ou regra que não esteja aqui.",
  },
  {
    name: "ver_horarios",
    description:
      "Horários de funcionamento reais, se a loja está aberta agora, antecedência mínima e próximos dias disponíveis. Use para qualquer pergunta sobre horário ou se está aberto.",
  },
  {
    name: "adicionar_item",
    description:
      "Adiciona ou ATUALIZA (substitui) um produto no pedido. Para produtos vendidos por unidades (Cento, Meio cento, Porção), 'quantidade' é o total de unidades; se o cliente falar em cento, meio cento ou porção, passe só o número que ele disse e use quantidade_em ('um cento' = 1 e centos; 'dois centos' = 2 e centos; 'meio cento' = 1 e meios_centos; '2 porções' = 2 e porcoes). Cento é 100 unidades e meio cento é 50. 'sabores' é a lista COMPLETA de sabores desejados (nunca deixe de fora um sabor que o cliente pediu), com a quantidade de cada um (substitui a anterior). Se o cliente deu só um sabor, não precisa informar a quantidade. Para mudar só os sabores, omita 'quantidade'. Se o sistema devolver erro, explique ao cliente com suas palavras e ofereça as alternativas.",
    parameters: {
      type: "OBJECT",
      properties: {
        produto: { type: "STRING", description: "Nome do produto como o cliente disse (ex.: cento, meio cento, porção)." },
        quantidade: { type: "INTEGER", description: "Total de unidades (ou de pacotes, em produtos de pacote fixo)." },
        quantidade_em: { type: "STRING", enum: [...QUANTITY_KINDS], description: "A palavra que o cliente usou. Padrão: unidades." },
        sabores: {
          type: "ARRAY",
          description: "Sabores e quantidade de cada um.",
          items: {
            type: "OBJECT",
            properties: {
              sabor: { type: "STRING", description: "Sabor como o cliente disse." },
              quantidade: { type: "INTEGER", description: "Unidades desse sabor." },
            },
            required: ["sabor"],
          },
        },
      },
      required: ["produto"],
    },
  },
  {
    name: "remover_item",
    description: "Tira um produto do pedido.",
    parameters: {
      type: "OBJECT",
      properties: { produto: { type: "STRING", description: "Produto a remover." } },
      required: ["produto"],
    },
  },
  {
    name: "ver_carrinho",
    description:
      "Mostra o pedido atual com subtotal calculado em código, o que falta preencher e o estado de cada item. Use antes de afirmar qualquer valor ou quando estiver em dúvida sobre o estado do pedido.",
  },
  {
    name: "definir_cliente",
    description:
      "Salva o nome do cliente e, se ele pedir, outro telefone de contato. O telefone do WhatsApp já é conhecido; só informe 'telefone_contato' se for diferente.",
    parameters: {
      type: "OBJECT",
      properties: {
        nome: { type: "STRING", description: "Nome do cliente." },
        telefone_contato: { type: "STRING", description: "Telefone com DDD, só se for diferente do WhatsApp." },
        email: { type: "STRING", description: "E-mail, só se o cliente oferecer. Não peça." },
      },
    },
  },
  {
    name: "definir_entrega",
    description:
      "Define entrega ou retirada. A entrega só vale nos bairros de ENTREGA dos DADOS DA LOJA; fora disso é SÓ retirada. Quem decide é a ferramenta: chame com o bairro que o cliente disse e só diga que não entregamos se ela recusar. Passe só o que o cliente ESCREVEU: o que ele não disse fica em branco e você pergunta (se ele só disse 'entrega', mande apenas tipo). Em entrega, informe rua, número, bairro e, quando o bairro for 'Centro', a cidade (referência é opcional; use 'Sem referência' se o cliente disser que não tem). Devolve a taxa de entrega do bairro.",
    parameters: {
      type: "OBJECT",
      properties: {
        tipo: { type: "STRING", enum: ["entrega", "retirada"] },
        rua: { type: "STRING" },
        numero: { type: "STRING" },
        bairro: { type: "STRING" },
        cidade: { type: "STRING", description: "Cidade do endereço (obrigatória quando o bairro é Centro)." },
        referencia: { type: "STRING" },
      },
      required: ["tipo"],
    },
  },
  {
    name: "verificar_data_hora",
    description:
      "Valida e salva a data e hora da encomenda com as regras reais da loja (horário de funcionamento, antecedência, horário já ocupado). NUNCA calcule datas: informe 'dia_da_semana' (ex.: sábado), 'dia_relativo' (hoje, amanha) ou 'data' (AAAA-MM-DD). Sem 'hora', devolve a janela de horários disponível naquele dia, para você perguntar o horário exato. 'periodo' (manha, tarde, noite) reduz a janela.",
    parameters: {
      type: "OBJECT",
      properties: {
        data: { type: "STRING", description: "AAAA-MM-DD ou DD/MM." },
        dia_da_semana: { type: "STRING", description: "domingo, segunda, terca, quarta, quinta, sexta ou sabado." },
        dia_relativo: { type: "STRING", enum: ["hoje", "amanha", "depois de amanha"] },
        hora: { type: "STRING", description: "Ex.: 15:30 ou 15h." },
        periodo: { type: "STRING", enum: ["manha", "tarde", "noite"] },
      },
    },
  },
  {
    name: "definir_pagamento",
    description:
      "Define quanto pagar agora (50 ou 100 por cento) e a forma (pix, cartao_credito ou cartao_debito). 50% só é permitido se todos os produtos aceitarem. Pode informar um dos dois por vez. Com o pedido JÁ CRIADO e ainda não pago, use quando o cliente quiser pagar de outra forma ou pedir o Pix de novo: a ferramenta troca e envia o novo pagamento. Não use se ele disser que já pagou.",
    parameters: {
      type: "OBJECT",
      properties: {
        percentual: { type: "INTEGER", enum: ["50", "100"], description: "50 ou 100." },
        forma: { type: "STRING", enum: ["pix", "cartao_credito", "cartao_debito"] },
      },
    },
  },
  {
    name: "ver_resumo",
    description:
      "Quando todos os dados estiverem completos: valida o pedido no site e ENVIA ao cliente o resumo oficial com total e valor a pagar. Depois peça apenas a confirmação do cliente; não repita o resumo e não invente valores.",
  },
  {
    name: "finalizar_pedido",
    description:
      "Cria o pedido e envia as instruções de pagamento. Só funciona depois de ver_resumo e se o cliente CONFIRMOU o resumo com um 'sim' claro em uma mensagem posterior. Nunca chame na mesma vez que ver_resumo.",
  },
  {
    name: "cancelar_pedido",
    description: "Descarta o pedido em andamento quando o cliente desistir ou pedir para recomeçar.",
  },
  {
    name: "chamar_humano",
    description:
      "Passa a conversa para a Vizinha (pausa o bot e avisa por WhatsApp). Use quando o cliente pedir uma pessoa, reclamar, tiver problema com pedido já feito, fizer pedido muito grande ou fora do padrão, perguntar algo que as ferramentas não respondem, ou estiver confuso/irritado após duas tentativas.",
    parameters: {
      type: "OBJECT",
      properties: { motivo: { type: "STRING", description: "Resumo curto do motivo, para a Vizinha." } },
      required: ["motivo"],
    },
  },
] as const;

export type ToolName = (typeof TOOL_DECLARATIONS)[number]["name"];

/** Conversas em que o esquecimento de sabor já foi cobrado neste turno. */
const flavorsChecked = new WeakSet<ToolDeps>();

async function addItem(args: Record<string, unknown>, deps: ToolDeps): Promise<ToolResult> {
  if (!text(args.produto)) return { ok: false, erro: "Informe o produto." };
  let draft = deps.getDraft();
  // Pedido anterior já foi criado: recomeça um rascunho novo para este pedido.
  if (draft.orderId) draft = await deps.resetDraft();

  const quantidade = toInt(args.quantidade);
  if (Number.isNaN(quantidade)) return { ok: false, erro: "A quantidade precisa ser um número." };
  const sabores = Array.isArray(args.sabores)
    ? args.sabores.map((entry) => {
        const item = entry as { sabor?: unknown; quantidade?: unknown };
        const amount = toInt(item?.quantidade);
        return { sabor: text(item?.sabor), quantidade: amount === undefined || Number.isNaN(amount) ? undefined : amount };
      })
    : undefined;

  const kinds: readonly string[] = [...QUANTITY_KINDS, "lotes"];
  const input: SetLineArgs = {
    produto: text(args.produto),
    quantidade,
    quantidade_em: kinds.includes(String(args.quantidade_em)) ? (args.quantidade_em as QuantityKind) : "unidades",
    sabores,
  };
  // O cliente falou em cento: vale a conta do código, não a do modelo.
  const cento = quantidade ? unitsFromCento(deps.lastCustomerText()) : null;
  const target = findProduct(deps.products, input.produto);
  if (cento && target.ok && usesUnits(target.product)) {
    input.quantidade = cento;
    input.quantidade_em = "unidades";
  }
  // O modelo já deixou sabores de fora por conta própria. Cobra uma vez por turno; depois segue, para não travar.
  if (sabores?.length && target.ok && !flavorsChecked.has(deps)) {
    const { saboresSugeridos, saboresApelidos } = target.product;
    const chosen = new Set(resolveFlavors(sabores, saboresSugeridos, saboresApelidos).resolved.map((entry) => entry.tipo));
    const asked = flavorsInMessage(deps.lastCustomerText(), saboresSugeridos, saboresApelidos);
    const forgotten = asked.filter((name) => !chosen.has(name));
    if (forgotten.length) {
      flavorsChecked.add(deps);
      return {
        ok: false,
        erro: `O cliente também pediu: ${joinNames(forgotten)}. Não foi anotado.`,
        sugestoes: ["Chame adicionar_item de novo com TODOS os sabores que ele pediu. Se não couberem na quantidade, explique o limite e deixe o cliente escolher; nunca escolha por ele."],
      };
    }
  }
  // Sabor que ninguém pediu nem aceitou não entra, por mais que o modelo insista.
  let invented: string[] = [];
  let result = setLine(deps.products, parseLines(draft), input);
  const pending: string[] = [];
  if (sabores?.length && target.ok) {
    const { id, saboresSugeridos, saboresApelidos } = target.product;
    const named = sabores.filter((entry) => entry.sabor);
    const optionOf = (entry: { sabor: string }) => resolveFlavors([entry], saboresSugeridos, saboresApelidos).resolved[0]?.tipo;
    const texts = deps.knownFlavorTexts?.();
    if (texts) {
      const noted = new Set(parseLines(draft).filter((line) => line.productId === id).flatMap((line) => line.selectedItems.map((item) => item.tipo)));
      const chosen = [...new Set(named.map(optionOf))].filter((name): name is string => Boolean(name) && !noted.has(name!));
      invented = inventedFlavors(chosen, texts, saboresSugeridos, saboresApelidos);
    }
    const understood = named.filter((entry) => {
      const option = optionOf(entry);
      return option && !invented.includes(option);
    });
    if (understood.length < named.length) {
      if (invented.length) pending.push(`O cliente NÃO pediu: ${joinNames(invented)}. Não foi anotado; não diga que trocou nem escolha por ele.`);
      if (!result.ok && named.some((entry) => !optionOf(entry))) pending.push(result.erro);
      // O que foi entendido fica guardado: senão o modelo refaz a lista de memória e perde sabores.
      const partial = understood.length && understood.every((entry) => entry.quantidade)
        ? setLine(deps.products, parseLines(draft), { ...input, sabores: understood })
        : null;
      if (!partial?.ok) {
        return {
          ok: false,
          erro: `${pending.join(" ")} Nada foi anotado.`,
          sugestoes: ["Chame adicionar_item de novo só com os sabores que o cliente pediu, com o nome da lista, mantendo a quantidade total. Pergunte o que ele quer no que faltar e espere a resposta."],
        };
      }
      result = partial;
      pending.push(`Já ficou anotado: ${partial.line.selectedItems.map((item) => `${item.quantidade} ${item.tipo}`).join(", ")}. Pergunte só sobre o que falta. Quando ele responder, mande a lista completa, com estes também.`);
    }
  }
  if (!result.ok) return { ...result };

  const updated = await deps.patchDraft({
    items: result.lines,
    stage: "COLLECTING",
    status: "ACTIVE",
    summarySentAt: null,
    whatsappOfferDueAt: null,
  });
  const cart = describeCart(deps.products, parseLines(updated));
  const view = cart.itens.find((item) => item.produto === result.product.nome);
  const hints: string[] = [...pending];
  if (result.status.missingUnits > 0 && result.product.precisaSelecaoDeTipos) {
    hints.push(
      `Faltam ${result.status.missingUnits} unidades sem sabor. Pergunte os sabores (até ${result.status.maxTypes}); sugira uma divisão concreta e peça confirmação, nunca complete sozinho.`,
    );
  }
  return {
    ok: true,
    atualizado: result.replaced,
    item: view,
    totalDosProdutos: cart.totalDosProdutos,
    avisos: hints,
    faltaPreencher: missingFields(updated, deps.products),
  };
}

async function viewMenu(deps: ToolDeps): Promise<ToolResult> {
  let delivery: Array<{ area: string; taxa: string }> | undefined;
  let deliveryArea: string | undefined;
  try {
    const info = await deps.api.storeInfo();
    deliveryArea = info.deliveryArea;
    delivery = deliveryFeesFrom(info).map((area) => ({ area: area.area, taxa: feeText(area.fee) }));
  } catch {
    // taxas são complementares; o cardápio continua válido sem elas
  }

  return {
    ok: true,
    linkDoCardapio: deps.business.cardapioUrl,
    produtos: deps.products.map((product) => {
      const price = finalUnitPrice(product);
      return {
        nome: product.nome,
        descricao: product.descricao,
        preco: money(price),
        precoParaDizer: spokenPrices(product).map((item) => `${item.text}: ${reais(item.price)}`),
        precoOriginal: product.emPromocao && price < Number(product.preco) ? money(Number(product.preco)) : undefined,
        vendidoPor: usesUnits(product) ? `unidades (preço para ${product.totalUnidades} un, proporcional acima do mínimo)` : "pacote fechado",
        minimoDeUnidades: usesUnits(product) ? lotSize(product) : product.totalUnidades,
        regraDeSabores: describeRule(product) || "sem escolha de sabores",
        sabores: String(product.categoria) === "COMBO" ? [] : availableFlavors(product).map((item) => (item.livre === null ? item.nome : `${item.nome} (${item.livre} disponíveis)`)),
        soFaleSeOClientePedir_acabouHoje: product.saboresIndisponiveis?.length ? product.saboresIndisponiveis : undefined,
        composicaoDoCombo: String(product.categoria) === "COMBO" ? product.comboItens : undefined,
        aceitaPagar50PorCento: product.permitePagamentoParcial,
        antecedenciaMinimaHoras: product.antecedenciaMinimaHoras ?? "regra da loja",
      };
    }),
    formasDePagamento: ["Pix", "Cartão de crédito", "Cartão de débito"],
    taxasDeEntrega: delivery,
    areaDeEntrega: deliveryArea ?? "Entregamos apenas do Centro de Cabedelo até Camboinha. Fora dessa área, só retirada.",
  };
}

async function viewHours(deps: ToolDeps): Promise<ToolResult> {
  const info = await deps.api.storeInfo();
  return {
    ok: true,
    abertoAgora: info.openNow,
    lojaFechadaPeloPainel: info.closedByOwner,
    horarioDeHoje: info.closedByOwner ? "fechado hoje" : info.todayHours,
    agendaDosProximosDias: calendarLines(info, deps.now()),
    horariosDeUmaSemanaNormal: info.weeklyHours,
    datasEspeciais: info.specialDates?.length ? info.specialDates : undefined,
    antecedenciaMinimaHoras: info.minimumLeadHours,
    proximosDiasDisponiveis: info.nextOpenDays,
    observacao:
      "Para uma data, vale agendaDosProximosDias (já inclui as datas especiais); horariosDeUmaSemanaNormal só vale para dias que não estão na agenda nem em datasEspeciais. Não invente feriado nem horário especial. A lista de próximos dias é parcial: dias mais adiante também podem estar disponíveis; confira com verificar_data_hora.",
    aceitaEncomendaParaOutroDia: info.acceptsOrdersForFutureDates,
    enderecoDeRetirada: [deps.business.pickupAddress, deps.business.pickupReference].filter(Boolean).join(" — "),
  };
}

async function setCustomer(args: Record<string, unknown>, deps: ToolDeps): Promise<ToolResult> {
  const patch: Record<string, unknown> = {};
  const nome = text(args.nome);
  if (nome) patch.customerName = nome.slice(0, 80);
  const phone = text(args.telefone_contato).replace(/\D/g, "");
  if (text(args.telefone_contato)) {
    if (phone.length < 10 || phone.length > 13) return { ok: false, erro: "Telefone inválido. Peça com DDD." };
    patch.phone = phone;
  }
  const email = text(args.email);
  if (email) {
    if (!/^\S+@\S+\.\S+$/.test(email)) return { ok: false, erro: "E-mail inválido." };
    patch.customerEmail = email;
  }
  if (Object.keys(patch).length === 0) return { ok: false, erro: "Nada para salvar: informe nome ou telefone." };
  const updated = await deps.patchDraft({ ...patch, stage: "COLLECTING", summarySentAt: null });
  return {
    ok: true,
    nome: updated.customerName,
    telefoneDeContato: updated.phone,
    faltaPreencher: missingFields(updated, deps.products),
  };
}

async function setFulfillment(input: Record<string, unknown>, deps: ToolDeps): Promise<ToolResult> {
  const known = deps.knownAddressTexts?.();
  const { kept, invented } = known
    ? keepSpokenAddress({ rua: text(input.rua), numero: text(input.numero), bairro: text(input.bairro), referencia: text(input.referencia) }, known)
    : { kept: {}, invented: [] };
  const args: Record<string, unknown> = { ...input, ...kept };
  const kind = norm(text(args.tipo));
  if (kind !== "entrega" && kind !== "retirada") return { ok: false, erro: "tipo deve ser 'entrega' ou 'retirada'." };

  if (kind === "retirada") {
    const updated = await deps.patchDraft({ fulfillmentType: "PICKUP", stage: "COLLECTING", summarySentAt: null });
    return {
      ok: true,
      modalidade: "retirada",
      enderecoDeRetirada: [deps.business.pickupAddress, deps.business.pickupReference].filter(Boolean).join(" — "),
      faltaPreencher: missingFields(updated, deps.products),
    };
  }

  // A entrega só vale na área atendida: confere o bairro ANTES de salvar qualquer coisa.
  const bairro = text(args.bairro) || deps.getDraft().deliveryNeighborhood || "";
  const cidade = text(args.cidade);
  let taxa: string | undefined;
  if (bairro) {
    // Se o site não responder, o bot usa a própria lista de bairros em vez de falhar.
    const info = await deps.api.storeInfo().catch(() => null);
    const check = checkDeliveryArea(info ? deliveryFeesFrom(info) : LOCAL_DELIVERY_FEES, bairro, cidade);
    if (!check.covered) {
      const area = info?.deliveryArea ?? "Entregamos apenas do Centro de Cabedelo até Camboinha. Fora dessa área, só retirada.";
      return check.needsCity
        ? {
            ok: false,
            erro: `"${bairro}" existe em mais de uma cidade.`,
            instrucao: "Pergunte em qual cidade fica o endereço (só entregamos em Cabedelo) e chame de novo com 'cidade'.",
          }
        : {
            ok: false,
            erro: `Não entregamos em ${bairro}${cidade ? ` (${cidade})` : ""}. ${area}`,
            instrucao:
              "Explique com gentileza até onde entregamos e ofereça RETIRADA. Se o cliente aceitar, chame definir_entrega com tipo=retirada. Nunca combine entrega fora da área nem taxa especial.",
          };
    }
    taxa = feeText(check.fee);
  }

  const patch: Record<string, unknown> = { fulfillmentType: "DELIVERY", stage: "COLLECTING", summarySentAt: null };
  if (text(args.rua)) patch.deliveryStreet = text(args.rua);
  if (text(args.numero)) patch.deliveryNumber = text(args.numero);
  if (text(args.bairro)) {
    const alreadyHasCity = cidade && normalizeCity(text(args.bairro)).includes(normalizeCity(cidade));
    patch.deliveryNeighborhood = cidade && !alreadyHasCity ? `${text(args.bairro)}, ${cidade}` : text(args.bairro);
  }
  if (text(args.referencia)) patch.deliveryReference = text(args.referencia);
  const updated = await deps.patchDraft(patch);
  return {
    ok: true,
    modalidade: "entrega",
    taxaDeEntrega: taxa,
    ...(invented.length
      ? { naoAnotado: `O cliente NÃO informou: ${invented.join(", ")}. Você não pode preencher por conta própria. Pergunte o que estiver em faltaPreencher.` }
      : {}),
    faltaPreencher: missingFields(updated, deps.products),
  };
}

async function checkDateTime(args: Record<string, unknown>, deps: ToolDeps): Promise<ToolResult> {
  const now = deps.now();
  const resolved = resolveDate(now, {
    data: text(args.data) || undefined,
    dia_da_semana: text(args.dia_da_semana) || undefined,
    dia_relativo: text(args.dia_relativo) || undefined,
  });
  if (!resolved.ok) return { ok: false, erro: resolved.erro };

  const info = await deps.api.storeInfo();
  let date = resolved.date;
  let nota: string | undefined;
  let day = dayStatus(info, date, now);

  // "Sábado" dito num sábado em que hoje não vale = o próximo sábado.
  if (!day.open && text(args.dia_da_semana) && describeLocalDate(date) === describeLocalDate(todayOf(now))) {
    date = addDays(date, 7);
    day = dayStatus(info, date, now);
    nota = `Hoje não dá para encomendar; considerei o próximo dia (${describeLocalDate(date)}).`;
  }

  const label = describeLocalDate(date);
  // Um dia que acabou de passar vira "ano que vem": quase sempre é engano, não uma encomenda para daqui a 11 meses.
  if (toInstant(date, { hour: 12, minute: 0 }).getTime() - now.getTime() > 300 * 86_400_000) {
    return {
      ok: false,
      erro: `Esse dia já passou. Hoje é ${describeLocalDate(todayOf(now))}. Confirme a data com o cliente.`,
      sugestoes: describeOpenDays(nextOpenDays(info, now)),
    };
  }

  // A data especial do painel vale antes do dia da semana, com ou sem horário informado.
  if (!day.open) {
    return {
      ok: false,
      diaDisponivel: false,
      erro: `Não dá para ${day.label}: ${day.reason}.`,
      sugestoes: describeOpenDays(nextOpenDays(info, now, date)),
      instrucao: "Diga isso com gentileza e ofereça as datas sugeridas. NÃO diga que esse dia está disponível nem pergunte horário para ele.",
    };
  }

  const closeHour = day.closeHour!;
  const period = PERIOD_WINDOWS[norm(text(args.periodo))];
  // Hoje, com a tarde já correndo, a janela começa no primeiro horário ainda possível.
  const firstHour = Number(day.from!.split(/[h:]/)[0]);
  const from = Math.max(firstHour, period?.from ?? 0);
  const to = Math.min(closeHour, period?.to ?? 24);

  if (!text(args.hora)) {
    if (from > to) {
      return { ok: false, erro: `Nesse período não atendemos em ${label}.`, sugestoes: [`Horário do dia: das ${day.from} às ${day.to}`] };
    }
    // Site antigo, sem as datas especiais dia a dia: confirma com ele antes de dizer que o dia está aberto.
    if (!hasCalendar(info)) {
      const probe = await deps.api.checkSchedule(toInstant(date, { hour: closeHour, minute: 0 }).toISOString(), []);
      if (!probe.ok) return { ok: false, erro: probe.reason || "Data indisponível.", sugestoes: probe.suggestions ?? [] };
    }
    return {
      ok: true,
      precisaDoHorario: true,
      data: label,
      ...(nota ? { observacao: nota } : {}),
      janelaDisponivel: `das ${from > firstHour ? `${from}h` : day.from} às ${to}h`,
      instrucao: `Pergunte o horário exato dentro da janela (intervalos de ${info.slotMinutes} minutos).`,
    };
  }

  const time = parseTime(text(args.hora));
  if (!time) return { ok: false, erro: `Não entendi o horário "${text(args.hora)}". Peça no formato 15h ou 15:30.` };

  const instant = toInstant(date, time);
  const productIds = parseLines(deps.getDraft()).map((line) => line.productId);
  const check = await deps.api.checkSchedule(instant.toISOString(), productIds);
  if (!check.ok) {
    return { ok: false, erro: check.reason || "Horário indisponível.", sugestoes: check.suggestions ?? [] };
  }

  const updated = await deps.patchDraft({ scheduledAt: instant.toISOString(), stage: "COLLECTING", summarySentAt: null });
  return {
    ok: true,
    definido: formatScheduledAt(updated.scheduledAt),
    faltaPreencher: missingFields(updated, deps.products),
  };
}

const ASK_OWNER = "Se o cliente está fazendo um pedido NOVO, comece por adicionar_item. Se quer mudar este pedido, não diga que trocou: explique em uma frase e chame chamar_humano.";

const PAYMENT_NAMES: Record<string, string> = { PIX: "Pix", CARTAO_CREDITO: "cartão de crédito", CARTAO_DEBITO: "cartão de débito" };
const SAYS_PAID = /\b(ja (paguei|pago|fiz|mandei|enviei|transferi)|paguei|transferi|comprovante|ta pago|esta pago)\b/;

/** Pedido já criado: a troca é feita no site e o novo pagamento sai na hora, pelo código. */
async function changeOrderPayment(args: Record<string, unknown>, deps: ToolDeps): Promise<ToolResult> {
  const draft = deps.getDraft();
  if (SAYS_PAID.test(norm(deps.lastCustomerText()).replace(/\bnao (paguei|transferi)\b/g, " "))) {
    return { ok: false, erro: "O cliente diz que já pagou: não mande outra cobrança.", instrucao: "Agradeça, diga que a confirmação chega por aqui assim que o pagamento cair e chame chamar_humano para a Vizinha conferir." };
  }
  const percent = toInt(args.percentual);
  if (percent !== undefined && percent !== draft.paymentPercentage) {
    return { ok: false, erro: "O pedido já foi criado e o percentual não muda por aqui.", instrucao: ASK_OWNER };
  }
  const method = parsePaymentMethod(args.forma);
  if (method === "AMBIGUOUS") return { ok: false, erro: "Pergunte se o cartão é de crédito ou de débito." };
  if (!method) return { ok: false, erro: "O pedido já foi criado. Para trocar o pagamento, informe a forma: Pix, cartão de crédito ou de débito." };

  const { ok, status, data } = await deps.api.changePayment(draft.id, method);
  const order = data?.order;
  // A forma devolvida é conferida: sem isso, o cliente receberia de novo o link antigo.
  if (!ok || !order || order.paymentMethod !== method || !(method === "PIX" ? data.pixCopyPaste : data.checkoutUrl)) {
    const retryable = status >= 500 || status === 401;
    // O modelo já prometeu "vou chamar a Vizinha" sem chamar: o aviso sai por aqui.
    if (!/já está pago/.test(data?.error ?? "")) {
      await deps.notifyOwner(`⚠️ ${draft.customerName || "Cliente"} (${draft.phone}) quer trocar o pagamento do pedido para ${PAYMENT_NAMES[method]} e eu não consegui. ${data?.error ?? ""}`.trim());
    }
    return {
      ok: false,
      erro: (!ok && data?.error) || "Não consegui trocar a forma de pagamento agora.",
      tentarNovamente: retryable,
      instrucao: ASK_OWNER,
    };
  }

  await deps.patchDraft({ paymentMethod: method });
  const code = order.code || order.id.slice(0, 8).toUpperCase();
  const intro = data.changed ? `Pronto, troquei o pedido *#${code}* para ${PAYMENT_NAMES[method]} 😊` : `Aqui está o pagamento do pedido *#${code}* 😊`;
  const amount = money(Number(order.chargedAmount));
  if (method === "PIX") {
    await deps.send(`${intro}\nValor a pagar agora: *${amount}*.\nCopie o código Pix da próxima mensagem e cole no app do seu banco (Pix copia e cola). Assim que o pagamento for confirmado, eu aviso por aqui.`);
    await deps.send(data.pixCopyPaste!);
  } else {
    await deps.send(`${intro}\nValor a pagar agora: *${amount}*.\nPague com cartão neste link seguro:\n${data.checkoutUrl}\nAssim que o pagamento for confirmado, eu aviso por aqui.`);
  }
  return {
    ok: true,
    pagamentoEnviado: true,
    instrucao: "O novo pagamento já foi enviado ao cliente. Não mande link nem código, não chame ver_resumo nem finalizar_pedido. No máximo uma frase curta.",
  };
}

async function setPayment(args: Record<string, unknown>, deps: ToolDeps): Promise<ToolResult> {
  if (deps.getDraft().orderId) return changeOrderPayment(args, deps);
  const patch: Record<string, unknown> = {};

  const percent = toInt(args.percentual);
  if (percent !== undefined) {
    if (percent !== 50 && percent !== 100) return { ok: false, erro: "O percentual deve ser 50 ou 100." };
    const lines = parseLines(deps.getDraft());
    const blocking = deps.products.filter(
      (product) => lines.some((line) => line.productId === product.id) && !product.permitePagamentoParcial,
    );
    if (percent === 50 && blocking.length) {
      return {
        ok: false,
        erro: `Pagamento de 50% não vale para: ${blocking.map((product) => product.nome).join(", ")}. Nesse pedido o pagamento é integral (100%).`,
      };
    }
    patch.paymentPercentage = percent;
  }

  if (args.forma !== undefined) {
    const method = parsePaymentMethod(args.forma);
    if (method === "AMBIGUOUS") return { ok: false, erro: "Pergunte se o cartão é de crédito ou de débito." };
    if (!method || !PAYMENT_METHODS.includes(method as (typeof PAYMENT_METHODS)[number])) {
      return { ok: false, erro: "Aceitamos Pix, cartão de crédito e cartão de débito. Não aceitamos dinheiro nem pagamento na entrega." };
    }
    patch.paymentMethod = method;
  }

  // Produto que só aceita pagamento integral: não há o que perguntar.
  const current = deps.getDraft();
  if (patch.paymentMethod && !patch.paymentPercentage && !current.paymentPercentage) {
    const ids = parseLines(current).map((line) => line.productId);
    if (deps.products.some((product) => ids.includes(product.id) && !product.permitePagamentoParcial)) patch.paymentPercentage = 100;
  }

  if (Object.keys(patch).length === 0) return { ok: false, erro: "Informe o percentual (50 ou 100) e/ou a forma de pagamento." };
  const updated = await deps.patchDraft({ ...patch, stage: "COLLECTING", summarySentAt: null });
  return { ok: true, faltaPreencher: missingFields(updated, deps.products) };
}

async function showSummary(deps: ToolDeps): Promise<ToolResult> {
  const draft = deps.getDraft();
  if (draft.orderId) {
    return { ok: false, erro: "Esse pedido já foi criado; não há resumo para confirmar.", instrucao: "Para trocar a forma de pagamento ou mandar o Pix de novo, chame definir_pagamento com a forma. Outras mudanças são com a Vizinha: chame chamar_humano." };
  }
  const missing = missingFields(draft, deps.products);
  if (missing.length) return { ok: false, erro: "Ainda faltam dados para o resumo.", faltaPreencher: missing };

  const result = await deps.api.requestOrder(draft.id, true);
  if (!result.ok || !result.data?.summary) {
    const retryable = result.status >= 500 || result.status === 401;
    return {
      ok: false,
      erro: result.data?.error || "Não consegui conferir o pedido agora.",
      tentarNovamente: retryable,
      instrucao: retryable
        ? "Problema técnico: diga que o pedido está salvo e que vai tentar de novo, sem transferir para humano."
        : "Explique o problema e ajuste o dado correspondente com o cliente.",
    };
  }

  await deps.send(result.data.summary);
  await deps.patchDraft({ stage: "AWAITING_CONFIRMATION", summarySentAt: deps.now().toISOString() });
  return {
    ok: true,
    instrucao:
      "O resumo oficial já foi enviado ao cliente e termina pedindo a confirmação. Não repita nem reescreva o resumo; no máximo uma frase curta. Aguarde o 'sim' do cliente.",
  };
}

async function finalizeOrder(deps: ToolDeps): Promise<ToolResult> {
  const draft = deps.getDraft();
  if (draft.orderId) return { ok: false, erro: "Esse pedido já foi criado.", instrucao: "Informe que o pedido já está registrado." };

  if (draft.stage !== "AWAITING_CONFIRMATION" || !draft.summarySentAt) {
    return { ok: false, erro: "O cliente ainda não viu o resumo atualizado. Chame ver_resumo e aguarde a confirmação." };
  }
  const answeredAfterSummary =
    draft.lastCustomerMessageAt && new Date(draft.lastCustomerMessageAt).getTime() > new Date(draft.summarySentAt).getTime();
  if (!answeredAfterSummary) {
    return { ok: false, erro: "O cliente ainda não respondeu ao resumo. Pergunte se confirma e aguarde." };
  }
  if (!isClearConfirmation(deps.lastCustomerText(), draft.paymentMethod)) {
    return { ok: false, erro: "O cliente não confirmou com clareza. Se ele pediu alguma mudança ou perguntou algo (mesmo dizendo 'sim' junto), resolva isso primeiro e chame ver_resumo de novo. Se não pediu nada, pergunte de forma simples: 'Posso confirmar o pedido?'" };
  }
  const missing = missingFields(draft, deps.products);
  if (missing.length) return { ok: false, erro: "O pedido mudou e está incompleto.", faltaPreencher: missing };

  const result = await deps.api.requestOrder(draft.id, false);
  const data = result.data;
  if (!result.ok || !data?.order) {
    const retryable = result.status >= 500 || result.status === 401;
    return {
      ok: false,
      erro: data?.error || "Não consegui criar o pedido agora.",
      tentarNovamente: retryable,
      instrucao: retryable
        ? "Problema técnico no pagamento: o pedido está salvo; diga que vai tentar de novo e peça 'tente novamente' se o cliente quiser."
        : "Explique o problema ao cliente e ajuste o necessário.",
    };
  }

  const order = data.order;
  const code = order.code || order.id.slice(0, 8).toUpperCase();
  const amount = money(Number(order.chargedAmount));
  if (data.pixCopyPaste) {
    await deps.send(
      `Seu pedido *#${code}* foi criado 😊\nValor a pagar agora: *${amount}*.\nCopie o código Pix da próxima mensagem e cole no app do seu banco.\n⚠️ A encomenda só é confirmada depois do pagamento. Assim que ele cair, eu aviso por aqui.`,
    );
    await deps.send(data.pixCopyPaste);
  } else if (data.checkoutUrl) {
    await deps.send(
      `Seu pedido *#${code}* foi criado 😊\nValor a pagar agora: *${amount}*.\nPague com cartão neste link seguro:\n${data.checkoutUrl}\n⚠️ A encomenda só é confirmada depois do pagamento. Assim que ele for aprovado, eu aviso por aqui.`,
    );
  } else {
    return { ok: false, erro: "O pedido foi criado, mas não veio a forma de pagamento.", instrucao: "Avise que a Vizinha vai enviar o pagamento." };
  }

  const view = describeDraft(deps.getDraft(), deps.products);
  await deps.notifyOwner(
    [
      `🆕 *Novo pedido pelo WhatsApp #${code}*`,
      `Cliente: ${view.nome ?? "-"} (${view.telefoneDeContato ?? "-"})`,
      ...view.itens.map((item) => `• ${item.unidades} un ${item.produto}: ${item.subtotal}`),
      `${view.modalidade === "entrega" ? "Entrega" : "Retirada"}: ${view.dataEHora ?? "-"}`,
      view.enderecoDeEntrega ? `Endereço: ${view.enderecoDeEntrega}` : null,
      `Pagamento: ${view.pagamento ?? "-"} • a pagar agora ${amount}`,
    ]
      .filter(Boolean)
      .join("\n"),
  );

  return {
    ok: true,
    numeroDoPedido: code,
    instrucao:
      "As instruções de pagamento já foram enviadas ao cliente. Agradeça em uma frase curta e diga que avisa quando o pagamento for confirmado.",
  };
}

/** Executa uma ferramenta pelo nome. Nunca lança: erros viram { ok: false } para o agente reformular. */
export async function executeTool(name: string, args: Record<string, unknown>, deps: ToolDeps): Promise<ToolResult> {
  const result = await runTool(name, args, deps);
  const missing = result.faltaPreencher;
  if (result.ok !== true || !Array.isArray(missing)) return result;
  return {
    ...result,
    proximoPasso: missing.length
      ? "Peça em UMA mensagem só tudo o que está em faltaPreencher."
      : "Pedido completo: chame ver_resumo agora, sem perguntar mais nada.",
  };
}

async function runTool(name: string, args: Record<string, unknown>, deps: ToolDeps): Promise<ToolResult> {
  try {
    switch (name) {
      case "enviar_cardapio": {
        const menu = buildMenuMessage(deps.products, deps.business);
        if (deps.sendAfterReply) deps.sendAfterReply(menu);
        else await deps.send(menu);
        return {
          ok: true,
          instrucao:
            "O cardápio oficial será enviado logo DEPOIS da sua mensagem. Não escreva produtos, sabores nem preços; termine dizendo que o cardápio vem logo abaixo e pergunte o que o cliente quer pedir.",
        };
      }
      case "ver_cardapio":
        return await viewMenu(deps);
      case "ver_horarios":
        return await viewHours(deps);
      case "adicionar_item":
        return await addItem(args, deps);
      case "remover_item": {
        const result = removeLine(deps.products, parseLines(deps.getDraft()), text(args.produto));
        if (!result.ok) return { ...result };
        const updated = await deps.patchDraft({ items: result.lines, stage: "COLLECTING", summarySentAt: null });
        return { ok: true, removido: result.product.nome, faltaPreencher: missingFields(updated, deps.products) };
      }
      case "ver_carrinho":
        return { ok: true, ...describeDraft(deps.getDraft(), deps.products) };
      case "definir_cliente":
        return await setCustomer(args, deps);
      case "definir_entrega":
        return await setFulfillment(args, deps);
      case "verificar_data_hora":
        return await checkDateTime(args, deps);
      case "definir_pagamento":
        return await setPayment(args, deps);
      case "ver_resumo":
        return await showSummary(deps);
      case "finalizar_pedido":
        return await finalizeOrder(deps);
      case "cancelar_pedido":
        await deps.resetDraft();
        return { ok: true, instrucao: "Pedido descartado. Pergunte, com gentileza, se o cliente quer recomeçar." };
      case "chamar_humano": {
        const reason = text(args.motivo) || "Cliente pediu atendimento humano";
        await deps.handoff(reason);
        return {
          ok: true,
          instrucao:
            "A Vizinha foi avisada e o bot ficará em pausa nesta conversa. Diga ao cliente, com gentileza, que ela continua por aqui em breve.",
        };
      }
      default:
        return { ok: false, erro: `Ferramenta desconhecida: ${name}` };
    }
  } catch (error) {
    return {
      ok: false,
      erro: "Falha técnica ao executar a ferramenta.",
      detalhe: error instanceof Error ? error.message : String(error),
      instrucao: "Peça um instante ao cliente e tente de novo; se persistir, use chamar_humano.",
    };
  }
}
