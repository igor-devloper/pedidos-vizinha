import type { Order, OrderItem, Pedido, PedidoItem, Prisma } from "@prisma/client";

import { getBusinessDateKey } from "@/lib/business-hours";
import { prisma } from "@/lib/db";
import { MANHIA_ORDER_HISTORY_QUERY, MANHIA_PEDIDO_HISTORY_QUERY } from "@/lib/order-history";
import { calculatePaymentAmounts, valorSemTaxa } from "@/lib/pedidos";
import { criarPadronizador, type Padronizador } from "@/lib/sabores-catalogo";
import { getCatalogoSabores } from "@/lib/sabores-service";
import { nomeDoProduto } from "@/lib/painel/nomes";
import type { PedidoPainel, StatusPainel } from "@/lib/painel/tipos";

const ORDER_STATUS: Record<Order["status"], StatusPainel> = {
  PENDING: "PENDENTE",
  PAID: "PAGO",
  READY: "PRONTO",
  DELIVERED: "ENTREGUE",
  CANCELLED: "CANCELADO",
};

const PEDIDO_STATUS: Record<Pedido["status"], StatusPainel> = {
  PENDENTE_PAGAMENTO: "PENDENTE",
  PAGO: "PAGO",
  EM_PREPARO: "PAGO",
  PRONTO: "PRONTO",
  ENTREGUE: "ENTREGUE",
  CANCELADO: "CANCELADO",
};

const iso = (data: Date | null | undefined) => data?.toISOString() ?? null;
const centavos = (valor: number) => Number(valor.toFixed(2));

const horaDaLoja = new Intl.DateTimeFormat("pt-BR", {
  timeZone: "America/Sao_Paulo",
  hour: "2-digit",
  minute: "2-digit",
});

/**
 * Valores do pedido sem a taxa da forma de pagamento: ela é paga pelo cliente e fica com o Mercado Pago, não é
 * faturamento da loja. O banco guarda os valores cobrados, com taxa.
 */
export function pagamentoDoPedido(input: {
  status: StatusPainel;
  provisao: number;
  total: number;
  metodo: Parameters<typeof calculatePaymentAmounts>[2];
  cobrado: number;
  saldoCobrado: number | null;
  saldoPagoEm: Date | null;
}) {
  const { feePercent } = calculatePaymentAmounts(input.total, 100, input.metodo);
  const semTaxa = (valor: number) => valorSemTaxa(valor, input.total, input.metodo);
  // Pendente nunca entrou; cancelado só conta se chegou a ser pago (tem provisão registrada).
  const entrou = input.status !== "PENDENTE" && (input.status !== "CANCELADO" || input.provisao > 0);
  const pagoComTaxa = entrou ? centavos(input.cobrado + (input.saldoPagoEm ? (input.saldoCobrado ?? 0) : 0)) : 0;
  const pago = semTaxa(pagoComTaxa);
  const cobrado = semTaxa(input.cobrado);
  const falta = (jaPago: number) => (input.saldoPagoEm ? 0 : Math.max(0, centavos(input.total - jaPago)));
  return {
    pagamento: { pago, pagoComTaxa, cobrado, cobradoComTaxa: input.cobrado, taxaPercentual: feePercent, saldo: falta(pago), segundaMetade: falta(cobrado) },
    // A provisão gravada é 10% do valor com taxa; a que vale é 10% do que a loja recebeu.
    provisao: pago > 0 ? Math.min(input.provisao, centavos(pago * 0.1)) : input.provisao,
  };
}

/** Quanto da provisão falta sair. Pedido cancelado não conta: o dinheiro volta para o cliente. */
function provisaoDoPedido(status: StatusPainel, provisao: number, transferida: number) {
  const vale = status !== "PENDENTE" && status !== "CANCELADO";
  return { pendente: vale ? Math.max(0, centavos(provisao - transferida)) : 0, transferida };
}

export const CAMPOS_VALORES_ORDER = {
  id: true, status: true, totalAmount: true, paymentMethod: true, chargedAmount: true,
  saldoTotalCobrado: true, saldoPagoAt: true, provisionAmount: true, provisionTransferred: true,
} as const;

export function valoresDoOrder(order: Pick<Order, keyof typeof CAMPOS_VALORES_ORDER>) {
  const status = ORDER_STATUS[order.status];
  const { pagamento, provisao } = pagamentoDoPedido({
    status,
    provisao: Number(order.provisionAmount),
    total: Number(order.totalAmount),
    metodo: order.paymentMethod,
    cobrado: Number(order.chargedAmount),
    saldoCobrado: order.saldoTotalCobrado === null ? null : Number(order.saldoTotalCobrado),
    saldoPagoEm: order.saldoPagoAt,
  });
  return { pagamento, provisao: provisaoDoPedido(status, provisao, Number(order.provisionTransferred)) };
}

export const CAMPOS_VALORES_PEDIDO = {
  id: true, status: true, subtotal: true, metodoPagamento: true, totalCobrado: true,
  saldoTotalCobrado: true, saldoPagoAt: true, provisionAmount: true, provisionTransferred: true,
} as const;

export function valoresDoPedido(pedido: Pick<Pedido, keyof typeof CAMPOS_VALORES_PEDIDO>) {
  const status = PEDIDO_STATUS[pedido.status];
  const { pagamento, provisao } = pagamentoDoPedido({
    status,
    provisao: Number(pedido.provisionAmount),
    total: Number(pedido.subtotal),
    metodo: pedido.metodoPagamento,
    cobrado: Number(pedido.totalCobrado),
    saldoCobrado: pedido.saldoTotalCobrado === null ? null : Number(pedido.saldoTotalCobrado),
    saldoPagoEm: pedido.saldoPagoAt,
  });
  return { pagamento, provisao: provisaoDoPedido(status, provisao, Number(pedido.provisionTransferred)) };
}

type OrderComItens = Order & { items: OrderItem[] };

export function orderParaPainel(order: OrderComItens, padrao: Padronizador): PedidoPainel {
  const status = ORDER_STATUS[order.status];
  const total = Number(order.totalAmount);
  const valores = valoresDoOrder(order);
  return {
    chave: `c:${order.id}`,
    id: order.id,
    origem: order.source === "WHATSAPP" ? "WHATSAPP" : order.source === "ADMIN" ? "PAINEL" : "SITE",
    codigo: order.code || order.id.slice(0, 10).toUpperCase(),
    status,
    confeiteira: order.isConfeiteira,
    cliente: order.customerName?.trim() || "Cliente sem nome",
    telefone: order.customerPhone,
    email: order.customerEmail,
    observacoes: null,
    criadoEm: order.createdAt.toISOString(),
    // O carrinho grava o horário da loja como se fosse UTC: lê os campos direto, sem converter fuso.
    dia: order.scheduledAt?.toISOString().slice(0, 10) ?? null,
    hora: order.scheduledAt?.toISOString().slice(11, 16) ?? null,
    entrega:
      order.fulfillmentType === "DELIVERY"
        ? {
            endereco: order.deliveryAddress || "Endereço não informado",
            referencia: order.deliveryReference,
            bairro: order.deliveryNeighborhood,
            mapsUrl: order.deliveryMapsUrl,
            taxa: Number(order.deliveryFee),
            taxaCombinada: order.deliveryFeeAgreed,
          }
        : null,
    pagamento: {
      forma: order.paymentMethodLabel,
      percentual: order.paymentPercentage,
      total,
      ...valores.pagamento,
      saldoPagoEm: iso(order.saldoPagoAt),
      saldoManual: Boolean(order.saldoPaymentId?.startsWith("manual-")),
      cobrancaSaldoEm: iso(order.saldoCobrancaEnviadaAt),
      cupom: null,
    },
    itens: order.items.map((item) => {
      const sabores = padrao.itens(item.selectedItems);
      const nome = nomeDoProduto(item.productName);
      return {
        id: item.id,
        produtoId: item.productId,
        nome,
        nomeNaVenda: nome === item.productName ? null : item.productName,
        quantidade: item.quantity,
        unidades: sabores.reduce((soma, sabor) => soma + sabor.quantidade, 0) || item.quantity,
        precoUnitario: Number(item.unitPrice),
        subtotal: Number(item.subtotal),
        sabores,
      };
    }),
    avisos: {
      cliente: iso(order.notificadoClienteAt),
      loja: iso(order.notificadoVizinhaAt),
      pronto: iso(order.notificadoProntoClienteAt),
      motoboy: iso(order.notifiedCourierAt),
      impresso: iso(order.impressoAutomaticamenteAt),
    },
    provisao: valores.provisao,
  };
}

type PedidoComItens = Omit<Pedido, "mpWebhookPayload"> & { itens: PedidoItem[] };

export function pedidoSimplesParaPainel(pedido: PedidoComItens, padrao: Padronizador): PedidoPainel {
  const status = PEDIDO_STATUS[pedido.status];
  const sabores = padrao.itens(pedido.itens);
  const nome = nomeDoProduto(pedido.produtoNomeSnapshot);
  const total = Number(pedido.subtotal);
  const valores = valoresDoPedido(pedido);
  return {
    chave: `s:${pedido.id}`,
    id: pedido.id,
    origem: "SITE",
    codigo: pedido.codigo,
    status,
    confeiteira: false,
    cliente: pedido.clienteNome.trim() || "Cliente sem nome",
    telefone: pedido.clienteTelefone,
    email: pedido.clienteEmail,
    observacoes: pedido.observacoes,
    criadoEm: pedido.createdAt.toISOString(),
    dia: getBusinessDateKey(pedido.dataEntrega),
    hora: horaDaLoja.format(pedido.dataEntrega),
    entrega: null,
    pagamento: {
      forma: pedido.metodoPagamentoLabel,
      percentual: pedido.percentualPagamento,
      total,
      ...valores.pagamento,
      saldoPagoEm: iso(pedido.saldoPagoAt),
      // Esta tabela não guarda quem pagou o saldo: sem link criado, só pode ter sido marcado à mão.
      saldoManual: Boolean(pedido.saldoPagoAt && !pedido.saldoInitPoint),
      cobrancaSaldoEm: iso(pedido.saldoCobrancaEnviadaAt),
      cupom: pedido.cupomCodigoSnapshot,
    },
    itens: [
      {
        id: pedido.id,
        produtoId: pedido.produtoId,
        nome,
        nomeNaVenda: nome === pedido.produtoNomeSnapshot ? null : pedido.produtoNomeSnapshot,
        quantidade: 1,
        unidades: pedido.totalUnidades,
        precoUnitario: Number(pedido.produtoPrecoSnapshot),
        subtotal: total,
        sabores,
      },
    ],
    avisos: {
      cliente: iso(pedido.notificadoClienteAt),
      loja: iso(pedido.notificadoVizinhaAt),
      pronto: iso(pedido.notificadoProntoClienteAt),
      motoboy: null,
      impresso: iso(pedido.impressoAutomaticamenteAt),
    },
    provisao: valores.provisao,
  };
}

/** Folga entre o relógio do banco e o do servidor, para não perder mudança no limite da consulta. */
const FOLGA_CURSOR_MS = 15_000;

/** Ponto de partida da próxima atualização automática. Gerar antes de consultar os pedidos. */
export const novoCursor = () => new Date(Date.now() - FOLGA_CURSOR_MS).toISOString();

/** Todos os pedidos, ou só os que mudaram depois de `desde` (atualização automática do painel). */
export async function carregarPedidosPainel(desde?: Date): Promise<PedidoPainel[]> {
  const where = desde ? { updatedAt: { gte: desde } } : undefined;
  const [catalogo, orders, pedidos] = await Promise.all([
    getCatalogoSabores(),
    prisma.order.findMany({ ...MANHIA_ORDER_HISTORY_QUERY, where }),
    prisma.pedido.findMany({ ...MANHIA_PEDIDO_HISTORY_QUERY, where }),
  ]);
  const padrao = criarPadronizador(catalogo);
  return [
    ...orders.map((order) => orderParaPainel(order, padrao)),
    ...pedidos.map((pedido) => pedidoSimplesParaPainel(pedido, padrao)),
  ].sort((a, b) => b.criadoEm.localeCompare(a.criadoEm));
}

/** Um pedido só, relido do banco: resposta das rotas que mudam o pedido. */
export async function carregarPedidoPainel(chave: string): Promise<PedidoPainel> {
  const id = chave.slice(2);
  const padrao = criarPadronizador(await getCatalogoSabores());
  if (chave.startsWith("c:")) {
    const order = await prisma.order.findUnique({ where: { id }, include: { items: true } });
    if (order) return orderParaPainel(order, padrao);
  } else {
    const pedido = await prisma.pedido.findUnique({
      where: { id },
      include: { itens: true },
      omit: { mpWebhookPayload: true },
    } satisfies Prisma.PedidoFindUniqueArgs);
    if (pedido) return pedidoSimplesParaPainel(pedido, padrao);
  }
  throw new Error("Pedido não encontrado.");
}
