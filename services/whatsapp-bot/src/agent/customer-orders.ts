// Pedidos que o cliente já fez (site, painel ou WhatsApp). Caso real: a cliente comprou no site, pediu no WhatsApp para
// trocar um sabor, disse "já fiz o pedido para o dia 31" e o bot perguntou o que ela queria pedir.

import { stripAccents } from "./name-matching.js";

export type CustomerOrder = {
  code: string;
  status: string;
  /** Relógio da loja gravado como UTC. */
  scheduledAt: string;
  fulfillmentType: string;
  deliveryAddress: string | null;
  deliveryNeighborhood: string | null;
  total: number;
  paymentPercentage: number;
  saldoPago: boolean;
  itens: Array<{ nome: string; quantidade: number; sabores: unknown }>;
};

const money = (value: number) => value.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

export function orderWhen(order: CustomerOrder) {
  const date = new Date(order.scheduledAt);
  const day = date.toLocaleDateString("pt-BR", { timeZone: "UTC", weekday: "long", day: "2-digit", month: "2-digit" });
  return `${day} às ${date.toISOString().slice(11, 16)}`;
}

function itemText({ nome, quantidade, sabores }: CustomerOrder["itens"][number]) {
  const flavors = (Array.isArray(sabores) ? sabores : []).flatMap((entry: { tipo?: unknown; quantidade?: unknown } | null) =>
    typeof entry?.tipo === "string" ? [`${Number(entry.quantidade) || ""} ${entry.tipo}`.trim()] : []);
  return flavors.length ? flavors.join(", ") : `${quantidade} ${nome}`;
}

function paymentText(order: CustomerOrder) {
  if (order.status === "PENDING") return "AGUARDANDO PAGAMENTO, ainda não confirmado";
  const paid = order.saldoPago ? 100 : order.paymentPercentage;
  const stage = order.status === "DELIVERED" ? "já entregue" : order.status === "READY" ? "pronto" : "confirmado";
  return `${stage}, ${paid}% pago`;
}

/** Uma linha por pedido, para as instruções do modelo e para o aviso à Vizinha. */
export function orderLines(orders: CustomerOrder[]) {
  return orders.map((order) => [
    `#${order.code}`,
    orderWhen(order),
    order.fulfillmentType === "DELIVERY"
      ? `entrega em ${[order.deliveryAddress, order.deliveryNeighborhood].filter(Boolean).join(", ")}`
      : "retirada",
    order.itens.map(itemText).join(" + "),
    `total ${money(order.total)}`,
    paymentText(order),
  ].join(" | "));
}

/** O cliente está dizendo que já tem pedido ("já fiz o pedido", "meu pedido", "já paguei")? */
export function mentionsExistingOrder(message: string) {
  // "Quero fazer meu pedido" é pedido novo.
  const text = stripAccents(message).toLowerCase()
    .replace(/\b(fazer|montar|fechar|finalizar|comecar)\s+(?:(?:o|um|outro|meu|minha|uma|outra)\s+)*(pedido|encomenda)/g, " ");
  return /\bja\s+(fiz|fizemos|tinha feito|tenho|pedi|encomendei|comprei|paguei|fechei)\b/.test(text)
    || /\b(fiz|tenho|fechei)\s+(o|um|uma|meu|minha)\s+(pedido|encomenda)\b/.test(text)
    || /\b(meu|minha|no|na|do|da|esse|essa)\s+(pedido|encomenda)\b/.test(text);
}

const ASKS_NEW_ORDER = /(o que|quais?|quant[oa]s?)\b[^?\n]*\b(pedir|pedido|quer|querer|gostaria|deseja|prefere|sabor(es)?|salgad\w*|centos?|horario)\b[^?\n]*\?|\b(retirada|entrega) ou (retirada|entrega)\b[^?\n]*\?|\b(montar|comecar|fazer) (o |um |seu )*pedido\b[^?\n]*\?/;

/** A resposta recomeça a venda com quem já comprou? */
export const asksForNewOrder = (reply: string) => ASKS_NEW_ORDER.test(stripAccents(reply).toLowerCase());

/** A resposta diz que mudou o pedido pronto? Só a Vizinha muda. */
export function claimsOrderChange(reply: string) {
  return /\b(alterei|troquei|mudei|atualizei|adicionei|acrescentei|retirei|coloquei|remarquei|cancelei)\b|\b(foi|esta|ficou) (alterad|trocad|atualizad|remarcad|cancelad)[oa]\b/
    .test(stripAccents(reply).toLowerCase());
}

/** Vai junto com a fala do cliente quando ele não está montando outro pedido. */
export function customerOrdersNotice(message: string, orders: CustomerOrder[]) {
  if (!orders.length) return null;
  const list = orderLines(orders).map((line) => `- ${line}`).join("\n");
  const lead = mentionsExistingOrder(message)
    ? "O cliente está falando de um pedido que JÁ FEZ. Não pergunte o que ele quer pedir, nem dia, horário ou pagamento."
    : "Este cliente JÁ TEM pedido. Antes de vender, veja se a mensagem é sobre ele (trocar sabor, mudar horário, tirar dúvida).";
  return `[Sistema] ${lead}\n${list}\nQuer mudar algo nesse pedido (mesmo dito antes nesta conversa)? Chame chamar_humano com a mudança: só a Vizinha altera. Se a agenda disser que esse dia está encerrado ou fechado, é só para encomenda NOVA: pedido já pago continua valendo. Só anote pedido novo se ele disser que quer OUTRO.`;
}

/** Resposta do código quando o modelo insiste em vender de novo. */
export function existingOrderReply(orders: CustomerOrder[]) {
  const list = orders.map((order) => `• *#${order.code}*: ${orderWhen(order)}, ${order.itens.map(itemText).join(" + ")}${order.status === "PENDING" ? " (aguardando pagamento)" : ""}`);
  return `Achei o seu pedido aqui 😊\n\n${list.join("\n")}\n\nQuer mudar alguma coisa nele? Me diz o que é que eu chamo a Vizinha.`;
}
