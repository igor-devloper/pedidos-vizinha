import { validateCartItemQuantities as validarQuantidades } from "../services/whatsapp-bot/src/order-quantity";
import { ajustarAoProduto } from "@/lib/sabores-catalogo";

export * from "../services/whatsapp-bot/src/order-quantity";

/** Mesma validação do bot, aceitando também os nomes antigos de salgado (ver lib/sabores-catalogo.ts). */
export function validateCartItemQuantities(input: Parameters<typeof validarQuantidades>[0]) {
  const { product } = input;
  return validarQuantidades(
    String(product.categoria) === "COMBO"
      ? input
      : { ...input, selectedItems: ajustarAoProduto(input.selectedItems, product.saboresSugeridos ?? []) },
  );
}
