import type { PedidoPainel } from "@/lib/painel/tipos";

/** Próximos dias que têm pedido, com a quantidade: vira atalho no seletor de dia. */
export function diasComPedido(pedidos: readonly PedidoPainel[], hoje: string, limite = 5) {
  const contagem = new Map<string, number>([[hoje, 0]]);
  for (const pedido of pedidos) {
    if (pedido.dia && pedido.dia >= hoje) contagem.set(pedido.dia, (contagem.get(pedido.dia) ?? 0) + 1);
  }
  return [...contagem]
    .sort(([a], [b]) => a.localeCompare(b))
    .slice(0, limite)
    .map(([dia, quantidade]) => ({ dia, quantidade }));
}

/** Hoje, se ainda há o que fazer hoje; senão, o próximo dia com pedido. */
export function diaInicial(pedidos: readonly PedidoPainel[], hoje: string) {
  const futuros = pedidos.flatMap((pedido) => (pedido.dia && pedido.dia >= hoje ? pedido.dia : [])).sort();
  return futuros[0] ?? hoje;
}
