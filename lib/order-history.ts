import { Prisma } from "@prisma/client";

/**
 * Consultas sem filtro de status e sem limite implicito. A paginacao futura deve
 * ser explicita e acompanhada de total/cursor no painel.
 */
export const MANHIA_ORDER_HISTORY_QUERY = {
  orderBy: [{ createdAt: "desc" }],
  include: { items: true },
} satisfies Prisma.OrderFindManyArgs;

/**
 * O painel (PedidoAdmin) nao usa `produto` nem o payload bruto do webhook. Incluir `produto`
 * trazia a imagem em base64 (Produto.imagemBase64) repetida em CADA pedido, e o painel refaz
 * essa consulta a cada poucos segundos: foi o que gerou centenas de GB de Fast Origin Transfer.
 * Nao volte a incluir `produto` aqui sem `omit: { imagemBase64: true }`.
 */
export const MANHIA_PEDIDO_HISTORY_QUERY = {
  orderBy: [{ createdAt: "desc" }],
  include: { itens: true },
  omit: { mpWebhookPayload: true },
} satisfies Prisma.PedidoFindManyArgs;
