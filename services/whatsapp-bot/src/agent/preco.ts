// Preço dito do jeito que o cliente pergunta: "Qual o valor do cento?" → "100 reais". A conta é daqui, nunca do modelo.

import { finalUnitPrice, lotSize, usesUnits, type AgentProduct } from "./cart.js";
import { unitsFromCento } from "./cento.js";
import { stripAccents } from "./name-matching.js";

/** "100 reais", "82,50 reais": como se fala, sem os centavos quando não tem. */
export const reais = (value: number) =>
  `${value.toLocaleString("pt-BR", { minimumFractionDigits: Number.isInteger(value) ? 0 : 2, maximumFractionDigits: 2 })} reais`;

/** "R$ 100" ou "R$ 82,50", para as mensagens montadas. */
export const precoCurto = (value: number) =>
  `R$ ${value.toLocaleString("pt-BR", { minimumFractionDigits: Number.isInteger(value) ? 0 : 2, maximumFractionDigits: 2 })}`;

export const priceForUnits = (product: AgentProduct, units: number) =>
  Number(((finalUnitPrice(product) * units) / product.totalUnidades).toFixed(2));

/** Preços que valem ser ditos de um produto vendido por unidade: cento, meio cento e o mínimo. */
export function spokenPrices(product: AgentProduct) {
  if (!usesUnits(product)) return [];
  const lot = lotSize(product);
  return [
    ...(lot <= 100 ? [{ units: 100, text: "o cento", price: priceForUnits(product, 100) }] : []),
    ...(lot <= 50 ? [{ units: 50, text: "meio cento", price: priceForUnits(product, 50) }] : []),
    ...(lot !== 100 && lot !== 50 ? [{ units: lot, text: `${lot} unidades (o mínimo)`, price: priceForUnits(product, lot) }] : []),
  ];
}

const plain = (text: string) => stripAccents(text).toLowerCase();
const ASKS_PRICE = /\b(valor|valores|precos?|custa|custam|quanto)\b/;

/** Unidades citadas na mensagem, quando só há um número que pode ser quantidade. */
export function unitsAsked(message: string) {
  const cento = unitsFromCento(message);
  if (cento) return cento;
  const text = plain(message).replace(/\d+\s*(%|h\b|hs\b|hrs?\b|horas?\b|reais\b)|\d+[/:.-]\d+|r\$\s*\d+/g, " ");
  const numbers = [...text.matchAll(/\b\d{2,4}\b/g)].map(([value]) => Number(value));
  return numbers.length === 1 ? numbers[0] : null;
}

/** O preço certo vai junto com a pergunta do cliente. Null se ele não perguntou preço. */
export function priceNotice(message: string, products: AgentProduct[]) {
  if (!ASKS_PRICE.test(plain(message))) return null;
  const byUnit = products.filter((product) => usesUnits(product) && product.precisaSelecaoDeTipos).slice(0, 3);
  if (!byUnit.length) return null;
  const units = unitsAsked(message);
  const lines = byUnit.map((product) => {
    const lot = lotSize(product);
    const list = spokenPrices(product).map((item) => `${item.text} = ${reais(item.price)}`).join("; ");
    const asked = !units ? "" : units < lot
      ? ` Ele falou em ${units}: o mínimo é ${lot}.`
      : ` ${units} unidades = ${reais(priceForUnits(product, units))}.`;
    return `- ${product.nome}: ${list}. A partir de ${lot} unidades.${asked}`;
  });
  return `[Sistema] Se ele perguntou preço, responda primeiro o valor, na medida que ele usou (cento, meio cento, quantidade), curto e simpático. Sem medida, diga o valor do cento e a partir de quantas unidades aceitamos.\n${lines.join("\n")}`;
}

/** Valores que o modelo pode citar por causa desta mensagem. */
export function spokenMoney(message: string, products: AgentProduct[]) {
  const units = unitsAsked(message);
  return products.filter(usesUnits).flatMap((product) => [
    ...spokenPrices(product).map((item) => item.price),
    ...(units && units >= lotSize(product) ? [priceForUnits(product, units)] : []),
  ]);
}
