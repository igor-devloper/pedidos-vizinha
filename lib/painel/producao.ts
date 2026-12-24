import type { Padronizador, Preparo } from "@/lib/sabores-catalogo";
import type { PedidoPainel, StatusPainel } from "@/lib/painel/tipos";

export type FiltroProducao = "FAZER" | "TUDO";

export const STATUS_DA_PRODUCAO: Record<FiltroProducao, readonly StatusPainel[]> = {
  FAZER: ["PAGO"],
  TUDO: ["PAGO", "PRONTO", "ENTREGUE"],
};

export const SEM_HORARIO = "sem horário";

export type LinhaProducao = {
  nome: string;
  preparo: Preparo | null;
  total: number;
  porHora: Record<string, number>;
};

export type Producao = {
  horas: string[];
  linhas: LinhaProducao[];
  totalPorHora: Record<string, number>;
  pedidosPorHora: Record<string, number>;
  total: number;
  pedidos: number;
  /** Pedidos do dia que ainda não foram pagos e por isso ficam de fora da conta. */
  aguardandoPagamento: number;
};

/** Soma os salgados do dia por tipo e por horário combinado. */
export function montarProducao(
  pedidos: readonly PedidoPainel[],
  dia: string,
  filtro: FiltroProducao,
  padrao: Padronizador,
): Producao {
  const doDia = pedidos.filter((pedido) => pedido.dia === dia);
  const contam = doDia.filter((pedido) => STATUS_DA_PRODUCAO[filtro].includes(pedido.status));
  const linhas = new Map<string, LinhaProducao>();
  const totalPorHora: Record<string, number> = {};
  const pedidosPorHora: Record<string, number> = {};
  let total = 0;

  const somar = (nomeBruto: string, hora: string, quantidade: number, temSabor: boolean) => {
    const sabor = temSabor ? padrao.buscar(nomeBruto) : null;
    const nome = sabor?.nome ?? nomeBruto;
    const linha = linhas.get(nome) ?? { nome, preparo: sabor?.preparo ?? null, total: 0, porHora: {} };
    linha.total += quantidade;
    linha.porHora[hora] = (linha.porHora[hora] ?? 0) + quantidade;
    linhas.set(nome, linha);
    totalPorHora[hora] = (totalPorHora[hora] ?? 0) + quantidade;
    total += quantidade;
  };

  for (const pedido of contam) {
    const hora = pedido.hora ?? SEM_HORARIO;
    pedidosPorHora[hora] = (pedidosPorHora[hora] ?? 0) + 1;
    for (const item of pedido.itens) {
      if (item.sabores.length === 0) somar(item.nome, hora, item.unidades, false);
      else for (const sabor of item.sabores) somar(sabor.tipo, hora, sabor.quantidade, true);
    }
  }

  return {
    horas: Object.keys(pedidosPorHora).sort((a, b) =>
      a === SEM_HORARIO ? 1 : b === SEM_HORARIO ? -1 : a.localeCompare(b),
    ),
    linhas: [...linhas.values()].sort((a, b) => b.total - a.total || a.nome.localeCompare(b.nome, "pt-BR")),
    totalPorHora,
    pedidosPorHora,
    total,
    pedidos: contam.length,
    aguardandoPagamento: doDia.filter((pedido) => pedido.status === "PENDENTE").length,
  };
}
