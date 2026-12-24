import { formatarDia, formatarHora, formatarReais, formatarTelefone } from "@/lib/painel/formato";
import { resumoDoItem } from "@/lib/painel/nomes";
import type { PedidoPainel } from "@/lib/painel/tipos";

/** Mensagem maior que isso o WhatsApp corta atrás de "ler mais": divide em partes, sem quebrar entrega. */
const LIMITE_POR_MENSAGEM = 3000;

/** Só vai para o motoboy o que está pago e ainda não saiu. */
export function podeIrParaRota(pedido: PedidoPainel) {
  return Boolean(pedido.entrega) && (pedido.status === "PAGO" || pedido.status === "PRONTO");
}

export function entregasDoDia(pedidos: readonly PedidoPainel[], dia: string) {
  return pedidos
    .filter((pedido) => pedido.dia === dia && pedido.entrega && pedido.status !== "CANCELADO")
    .sort((a, b) => (a.hora ?? "99").localeCompare(b.hora ?? "99") || a.cliente.localeCompare(b.cliente, "pt-BR"));
}

function blocoDaEntrega(pedido: PedidoPainel, numero: number) {
  const entrega = pedido.entrega!;
  const bairro = entrega.bairro && !entrega.endereco.toLowerCase().includes(entrega.bairro.toLowerCase());
  return [
    `*${numero}. ${pedido.hora ? formatarHora(pedido.hora) : "Sem horário"} · ${pedido.cliente}*`,
    `📍 ${entrega.endereco}${bairro ? ` · ${entrega.bairro}` : ""}`,
    entrega.referencia ? `🏠 ${entrega.referencia}` : null,
    entrega.mapsUrl ? `🗺️ ${entrega.mapsUrl}` : null,
    pedido.telefone ? `📞 ${formatarTelefone(pedido.telefone)}` : null,
    ...pedido.itens.map((item) => {
      const { titulo, unidades } = resumoDoItem(item);
      return `📦 ${titulo} (${unidades})`;
    }),
    entrega.taxaCombinada ? null : "🛵 Taxa de entrega a combinar",
    pedido.pagamento.saldo > 0 ? `💰 Falta pagar ${formatarReais(pedido.pagamento.saldo)}` : "✅ Pago",
    `Pedido #${pedido.codigo}`,
  ]
    .filter(Boolean)
    .join("\n");
}

/** Lista de entregas do dia pronta para o WhatsApp do motoboy, em ordem de horário. */
export function montarMensagensDaRota(pedidos: readonly PedidoPainel[], dia: string): string[] {
  const entregas = entregasDoDia(pedidos, dia).filter(podeIrParaRota);
  if (entregas.length === 0) return [];
  const titulo = `🛵 *Entregas de ${formatarDia(dia)}*\n${entregas.length} ${entregas.length === 1 ? "entrega" : "entregas"}, em ordem de horário.`;

  const partes: string[] = [];
  let atual = titulo;
  entregas.forEach((pedido, indice) => {
    const bloco = blocoDaEntrega(pedido, indice + 1);
    if (atual !== titulo && atual.length + bloco.length > LIMITE_POR_MENSAGEM) {
      partes.push(atual);
      atual = bloco;
    } else {
      atual = `${atual}\n\n${bloco}`;
    }
  });
  return [...partes, atual];
}
