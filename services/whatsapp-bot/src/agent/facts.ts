// Fatos que o atendente precisa ter na ponta da língua (cardápio, bairros, retirada) e as travas
// contra os erros vistos em conversas reais: endereço inventado, "não entregamos" em bairro atendido
// e marcações internas copiadas do histórico para a resposta.

import { availableFlavors, describeCento, describeRule, finalUnitPrice, lotSize, usesUnits, type AgentProduct } from "./cart.js";
import { joinNames } from "../flavor-availability.js";
import { checkDeliveryArea, type DeliveryAreaFee } from "./delivery-area.js";
import { stripAccents } from "./name-matching.js";
import { reais, spokenPrices } from "./preco.js";

const money = (value: number) => value.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const feeText = (value: number) => (value > 0 ? money(value) : "grátis");
const normalize = (value: string) => stripAccents(value).toLowerCase().replace(/\s+/g, " ").trim();

function productFact(product: AgentProduct) {
  const price = money(finalUnitPrice(product));
  const parts = usesUnits(product)
    ? [
        `PREÇO PARA DIZER: ${spokenPrices(product).map((item) => `${item.text} ${reais(item.price)}`).join("; ")}`,
        `${price} a cada ${product.totalUnidades} unidades`,
        `mínimo ${lotSize(product)}; acima disso vale QUALQUER quantidade (preço proporcional)`,
      ]
    : [`${price} o pacote com ${product.totalUnidades} unidades`];
  const rule = describeRule(product);
  if (rule) parts.push(rule);
  const cento = describeCento(product);
  if (cento) parts.push(cento);
  const soldOut = product.saboresIndisponiveis ?? [];
  if (String(product.categoria) === "COMBO" && soldOut.length) {
    parts.push(`INDISPONÍVEL HOJE (acabou: ${joinNames(soldOut)}); não anote este combo`);
  } else if (product.precisaSelecaoDeTipos && String(product.categoria) !== "COMBO" && product.saboresSugeridos.length) {
    const stock = availableFlavors(product);
    const available = stock.map((item) => item.nome);
    parts.push(`sabores de hoje: ${available.length ? available.join(", ") : "nenhum"}`);
    const nicknames = available.flatMap((name) => {
      const others = (product.saboresApelidos?.[name] ?? []).filter((other) => other.length <= 30);
      return others.length ? [`${name} = ${others.join(" = ")}`] : [];
    });
    if (nicknames.length) parts.push(`outros nomes do mesmo sabor (temos, não diga que não): ${nicknames.join("; ")}`);
    if (product.saboresLivres && available.length) {
      parts.push(`ESTOQUE (quantidade disponível, máximo que dá para vender): ${stock.map((item) => `${item.nome} ${item.livre}`).join(", ")}`);
    }
    if (soldOut.length) parts.push(`ACABOU HOJE (não anote; só fale disso se o cliente pedir este sabor): ${joinNames(soldOut)}`);
  }
  parts.push(product.permitePagamentoParcial ? "aceita pagar 50% ou 100%" : "só pagamento de 100%");
  return `- ${product.nome}: ${parts.join(" | ")}`;
}

export function buildFacts(options: {
  products: AgentProduct[];
  deliveryFees: DeliveryAreaFee[];
  pickupAddress: string;
  pickupReference?: string;
}) {
  // A lista tem grafias sem acento só para o casamento; na conversa basta uma de cada.
  const delivery = options.deliveryFees.map((area) => {
    const names = area.neighborhoods.filter(
      (name, index, all) => !/^(jd|j)\b/i.test(name) && all.findIndex((other) => normalize(other) === normalize(name)) === index,
    );
    return `- ${feeText(area.fee)}: ${names.join(", ")}`;
  });

  const promotions = options.products.filter((product) => product.emPromocao && Number(product.descontoPercentual) > 0);

  return [
    "CARDÁPIO (preços e regras atuais)",
    ...options.products.map(productFact),
    "",
    "PROMOÇÕES",
    ...(promotions.length
      ? promotions.map((product) => `- ${product.nome}: ${money(finalUnitPrice(product))} (de ${money(Number(product.preco))})`)
      : ["- Nenhuma promoção, desconto, brinde, cupom ou oferta especial ativa. NÃO existe nada disso; nunca ofereça nem mencione."]),
    "",
    "ENTREGA (somente em Cabedelo, nestes bairros)",
    ...delivery,
    "- Qualquer outro bairro ou cidade: só retirada.",
    "",
    "RETIRADA (único endereço; copie exatamente)",
    `- ${[options.pickupAddress, options.pickupReference].filter(Boolean).join(" — ")}`,
  ].join("\n");
}

// "Rua/Avenida/Travessa Nome Próprio". "me diga a rua e o número" não casa (nome precisa de maiúscula).
const STREET = /(?<![\p{L}])(?:[Rr]ua|RUA|R\.|[Aa]venida|AVENIDA|Av\.|[Tt]ravessa)\s+(\p{Lu}[\p{L}'’]*\.?(?:\s+(?:(?:de|da|do|dos|das)\s+)?\p{Lu}[\p{L}'’]*\.?)*)/gu;

/** Ruas citadas na resposta que não aparecem no endereço da loja nem em nada que o cliente ou a Vizinha disseram. */
export function findUnknownStreets(reply: string, knownTexts: string[]) {
  const corpus = normalize(knownTexts.join(" \n "));
  const unknown: string[] = [];
  for (const match of reply.matchAll(STREET)) {
    const words = normalize(match[1]).replace(/\./g, "").split(" ");
    if (!corpus.includes(words.slice(0, 2).join(" "))) unknown.push(match[0].trim());
  }
  return unknown;
}

/** Bairro atendido citado pelo cliente nesta mensagem, ou null. */
export function mentionedDeliveryArea(message: string, fees: DeliveryAreaFee[]) {
  // "Travessa Santa Catarina, Camboinha": nome de rua não é bairro.
  const places = message.replace(/\b(rua|r\.|avenida|av\.?|travessa|tv\.?|pra[cç]a|loteamento|condom[ií]nio|edif[ií]cio)\s+[^,\n\d]+/gi, " ");
  const check = checkDeliveryArea(fees, places);
  if (!check.covered) return null;
  const target = normalize(places);
  const name = fees
    .flatMap((area) => area.neighborhoods)
    .filter((neighborhood) => target.includes(normalize(neighborhood)))
    .sort((a, b) => b.length - a.length)[0];
  return name ? { name, fee: check.fee, feeText: feeText(check.fee) } : null;
}

const DENIES_DELIVERY = /n[aã]o (fazemos (a )?entregas?|entregamos|atendemos (essa|esse|nessa|nesse|a[ií]|l[aá]|para|em|no|na))|fora da (nossa )?[aá]rea/i;

export const deniesDelivery = (reply: string) => DENIES_DELIVERY.test(reply);

/**
 * O modelo escreveu uma chave ou um código Pix? Ele nunca tem uma verdadeira (o código sai pelo sistema), e nos
 * testes chegou a inventar um CPF: o cliente pagaria a um desconhecido.
 */
export function writesPixKey(reply: string) {
  return /br\.gov\.bcb|\b0002\d{4,}|\b\d{3}\.\d{3}\.\d{3}-\d{2}\b|\b\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}\b/i.test(reply)
    || /\b(chave|c[oó]digo)\b[^:\n]{0,40}:[\s*`_]*(?=\S*[\d@])[\w.@+()/-]{6,}/i.test(reply);
}

/** Caso real: "Pronto, alterei para o Pix!" sem nada ter sido trocado, com o link antigo do cartão. */
export function claimsPaymentChange(reply: string) {
  return /\b(alterei|troquei|mudei|atualizei|alterad[oa]|trocad[oa]|gerei)\b[^.!?\n]*\b(pix|cart[aã]o|pagamento|link)\b/i.test(reply);
}

/** Tira da resposta as marcações internas que o modelo às vezes copia do histórico. */
export function sanitizeReply(reply: string) {
  return reply
    .replace(/\[(?:Vizinha|Sistema|Aviso do sistema)\][^\n]*/gi, "")
    .replace(/\[mensagem sem texto\]/gi, "")
    // Negrito do WhatsApp é um asterisco só. Isto vale só para o texto do modelo: o código Pix tem "***" de verdade.
    .replace(/\*{2,}/g, "*")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

// --- Travas contra invenção de ofertas e de horários especiais -----------------------------------------------------
// Caso real: o cliente perguntou do dia 31 e o bot falou em "oferta especial" que ninguém cadastrou.

const OFFER_TERMS = /\b(ofertas?|promo[cç][aã]o|promo[cç][oõ]es|promocional|descontos?|brindes?|cortesias?|cupom|cupons|black friday|liquida[cç][aã]o|(pre[cç]o|condi[cç][aã]o|pacote|combo|oferta|valor) especial|de gra[çc]a|bonus|b[oô]nus)\b/i;
const SCHEDULE_TERMS = /\b(hor[aá]rio|funcionamento|expediente|atendimento) (especial|diferenciado|diferente|reduzido|estendido|de feriado)|\b(feriado|v[eé]spera|r[eé]veillon|ano novo|plant[aã]o)\b/i;
const DENIAL = /\b(n[aã]o|nenhum|nenhuma|sem|nunca)\b/i;

function sentences(text: string) {
  return text.split(/(?<=[.!?])\s+|\n+/).map((part) => part.trim()).filter(Boolean);
}

/**
 * Frases da resposta que afirmam promoção/oferta/desconto sem existir uma ativa no cardápio, ou horário
 * especial/feriado sem data especial cadastrada no painel. Frases que negam ("não temos promoção") passam.
 */
export function findInventedClaims(reply: string, context: { hasPromotion: boolean; hasSpecialDates: boolean }) {
  const invented: string[] = [];
  for (const sentence of sentences(reply)) {
    if (DENIAL.test(sentence)) continue;
    if (!context.hasPromotion && OFFER_TERMS.test(sentence)) invented.push(sentence);
    else if (!context.hasSpecialDates && SCHEDULE_TERMS.test(sentence)) invented.push(sentence);
  }
  return invented;
}
