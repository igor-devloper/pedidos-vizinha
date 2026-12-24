// Estoque limitado e mais de um cliente fechando: quem confirma primeiro leva. Aqui o código descobre o que
// deixou de caber no pedido de quem ainda não confirmou e monta o aviso, sem depender do modelo.

import { flavorKey, filterAvailableFlavors, isFlavorUnavailable, joinNames, productFlavorNames } from "../flavor-availability.js";
import type { AgentProduct, CartLine } from "./cart.js";

export type Shortage = { tipo: string; pedido: number; livre: number };

/** O que o pedido pede e não tem mais. Use com produtos que já passaram por `applyStock`. */
export function stockShortage(products: AgentProduct[], lines: CartLine[]): Shortage[] {
  const wanted = new Map<string, Shortage>();
  for (const line of lines) {
    const product = products.find((entry) => entry.id === line.productId);
    if (!product) continue;
    for (const { tipo, quantidade } of line.selectedItems) {
      if (quantidade <= 0) continue;
      const key = flavorKey(tipo);
      const livre = isFlavorUnavailable(tipo, product.saboresIndisponiveis ?? [])
        ? 0
        : product.saboresLivres ? Math.max(0, product.saboresLivres[key] ?? 0) : Infinity;
      const current = wanted.get(key);
      wanted.set(key, { tipo, pedido: (current?.pedido ?? 0) + quantidade, livre: Math.min(livre, current?.livre ?? Infinity) });
    }
  }
  return [...wanted.values()].filter((item) => item.pedido > item.livre);
}

/** Aviso para o cliente. Não diz que o pedido existe nem que o outro cliente pagou: só o que é certo. */
export function stockShortageMessage(shortage: Shortage[], products: AgentProduct[], lines: CartLine[], customerName?: string | null) {
  const name = customerName?.trim().split(/\s+/)[0];
  const gone = shortage.map(({ tipo, pedido, livre }) =>
    livre > 0 ? `• *${tipo}*: você pediu ${pedido} e agora só temos ${livre}` : `• *${tipo}*: acabou`);
  const short = new Set(shortage.map((item) => flavorKey(item.tipo)));
  const ids = new Set(lines.map((line) => line.productId));
  const options = new Map<string, string>();
  for (const product of products.filter((entry) => ids.has(entry.id))) {
    for (const flavor of filterAvailableFlavors(productFlavorNames(product), product.saboresIndisponiveis ?? [])) {
      const key = flavorKey(flavor);
      const free = product.saboresLivres ? product.saboresLivres[key] ?? 0 : Infinity;
      if (free > 0 && !short.has(key)) options.set(key, free <= 100 ? `${flavor} (${free})` : flavor);
    }
  }
  return [
    `${name ? `${name}, um` : "Um"} aviso sobre o seu pedido, que ainda não estava confirmado. 😕 Nosso estoque é limitado, quem fecha primeiro garante, e já não temos tudo:`,
    gone.join("\n"),
    options.size
      ? `Ainda temos: ${joinNames([...options.values()])}.\nMe diz por qual quer trocar que eu refaço o seu pedido.`
      : "No momento não tenho outro sabor para colocar no lugar. Se quiser mudar o pedido, me avisa por aqui.",
  ].join("\n\n");
}
