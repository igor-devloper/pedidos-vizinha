import { Prisma } from "@prisma/client";

import { lerAvisoVagas, type AvisoVagas } from "@/lib/aviso-vagas";
import { getBusinessDateKey, getUnavailableFlavors } from "@/lib/business-hours";
import { prisma } from "@/lib/db";
import { calcularEstoque, EstoqueError, faltaNoEstoque, montarLimites, type LinhaEstoque, type PedidoNoEstoque } from "@/lib/estoque";
import { flavorKey, normalizeUnavailableFlavors, productFlavorNames } from "@/lib/flavor-availability";
import { criarPadronizador, type ItemSabor } from "@/lib/sabores-catalogo";
import { faltaMigracao, getCatalogoSabores } from "@/lib/sabores-service";

type Banco = Prisma.TransactionClient;
const HORA = 3_600_000;
const ID = "singleton";

export type EstoquePainel = { porEstoque: boolean; ate: string; linhas: LinhaEstoque[]; aviso: AvisoVagas | null };

/** Com estoque contado, um Pix esquecido não pode segurar salgado o dia todo. */
export const PIX_COM_ESTOQUE_MS = 2 * HORA;

/** Até quando um pedido sem pagamento segura o estoque. */
function seguraAte(order: { createdAt: Date; pixExpirationDate: Date | null; mercadoPagoPaymentId: string | null }) {
  // Dez minutos a mais: quem paga no último segundo não pode perder o salgado enquanto a confirmação chega.
  if (order.pixExpirationDate) return new Date(order.pixExpirationDate.getTime() + HORA / 6);
  // Cartão em análise segura um dia; quem só abriu a tela de pagamento, uma hora.
  return new Date(order.createdAt.getTime() + (order.mercadoPagoPaymentId ? 24 : 1) * HORA);
}

async function lerControle(tx: Banco) {
  try {
    return await tx.controleEstoque.findUnique({ where: { id: ID } });
  } catch (error) {
    if (faltaMigracao(error)) return null;
    throw error;
  }
}

async function lerPedidos(tx: Banco, desdeContagem: Date | null, ignorar?: string): Promise<PedidoNoEstoque[]> {
  const prontos = desdeContagem ? [{ prontoAt: { gt: desdeContagem } }] : [];
  const [orders, pedidos] = await Promise.all([
    tx.order.findMany({
      where: {
        ...(ignorar ? { id: { not: ignorar } } : {}),
        status: { not: "CANCELLED" },
        OR: [{ status: { in: ["PENDING", "PAID"] } }, ...prontos],
      },
      select: {
        id: true, status: true, createdAt: true, scheduledAt: true, prontoAt: true, pixExpirationDate: true, mercadoPagoPaymentId: true,
        items: { select: { selectedItems: true } },
      },
    }),
    tx.pedido.findMany({
      where: { status: { not: "CANCELADO" }, OR: [{ status: { in: ["PENDENTE_PAGAMENTO", "PAGO", "EM_PREPARO"] } }, ...prontos] },
      select: { id: true, status: true, createdAt: true, dataEntrega: true, prontoAt: true, itens: { select: { tipo: true, quantidade: true } } },
    }),
  ]);
  return [
    ...orders.map((order) => ({
      id: order.id,
      situacao: ({ PENDING: "PENDENTE", PAID: "PAGO", READY: "PRONTO", DELIVERED: "ENTREGUE", CANCELLED: "ENTREGUE" } as const)[order.status],
      criadoEm: order.createdAt,
      dia: order.scheduledAt?.toISOString().slice(0, 10) ?? null,
      prontoEm: order.prontoAt,
      seguraAte: seguraAte(order),
      itens: order.items.flatMap((item) => (Array.isArray(item.selectedItems) ? (item.selectedItems as ItemSabor[]) : [])),
    })),
    ...pedidos.map((pedido) => ({
      id: pedido.id,
      situacao:
        pedido.status === "PENDENTE_PAGAMENTO" ? ("PENDENTE" as const)
          : pedido.status === "PRONTO" ? ("PRONTO" as const)
            : pedido.status === "ENTREGUE" ? ("ENTREGUE" as const)
              : ("PAGO" as const),
      criadoEm: pedido.createdAt,
      dia: getBusinessDateKey(pedido.dataEntrega),
      prontoEm: pedido.prontoAt,
      seguraAte: new Date(pedido.createdAt.getTime() + 24 * HORA),
      itens: pedido.itens,
    })),
  ];
}

async function calcular(tx: Banco, regra: { ate: string; desde: Date }, ignorar?: string) {
  const [catalogo, contagens] = await Promise.all([getCatalogoSabores(), tx.estoqueSabor.findMany()]);
  const primeira = contagens.length ? new Date(Math.min(...contagens.map((item) => item.contadoEm.getTime()))) : null;
  const pedidos = await lerPedidos(tx, primeira, ignorar);
  const padrao = criarPadronizador(catalogo);
  // Os pedidos guardam o nome da época: `itens` soma apelidos no nome oficial.
  const normalizados = pedidos.map((pedido) => ({ ...pedido, itens: padrao.itens(pedido.itens) }));
  return { padrao, catalogo, linhas: calcularEstoque({ catalogo, padrao, contagens, pedidos: normalizados, ...regra, agora: new Date() }) };
}

/** Para o painel. Com `ate`, mostra como ficaria a conta com outra data. */
export async function carregarEstoque(ate?: string): Promise<EstoquePainel> {
  const controle = await prisma.controleEstoque.findUnique({ where: { id: ID } });
  const dia = ate ?? controle?.ate ?? getBusinessDateKey(new Date());
  const desde = controle?.porEstoque && dia === controle.ate ? controle.desde : new Date();
  const [{ linhas }, aviso] = await Promise.all([calcular(prisma, { ate: dia, desde }), lerAvisoVagas()]);
  return { porEstoque: controle?.porEstoque ?? false, ate: dia, linhas, aviso };
}

export async function salvarEstoque(input: { porEstoque: boolean; ate: string; contagens: { nome: string; quantidade: number | null }[] }) {
  await prisma.$transaction(async (tx) => {
    await tx.controleEstoque.upsert({ where: { id: ID }, update: {}, create: { id: ID, ate: input.ate } });
    await tx.$queryRaw`SELECT 1 FROM "ControleEstoque" WHERE "id" = ${ID} FOR UPDATE`;
    const atual = await tx.controleEstoque.findUniqueOrThrow({ where: { id: ID } });
    const agora = new Date();
    const recomeca = input.porEstoque && (!atual.porEstoque || atual.ate !== input.ate);
    await tx.controleEstoque.update({
      where: { id: ID },
      data: { porEstoque: input.porEstoque, ate: input.ate, ...(recomeca ? { desde: agora } : {}) },
    });

    const padrao = criarPadronizador(await getCatalogoSabores());
    const gravados = await tx.estoqueSabor.findMany();
    for (const { nome: bruto, quantidade } of input.contagens) {
      const nome = padrao.nomeOficial(bruto);
      const mesmos = gravados.filter((item) => flavorKey(padrao.nomeOficial(item.nome)) === flavorKey(nome)).map((item) => item.nome);
      if (mesmos.length) await tx.estoqueSabor.deleteMany({ where: { nome: { in: mesmos } } });
      if (quantidade !== null) await tx.estoqueSabor.create({ data: { nome, quantidade, contadoEm: agora } });
    }
  });
  return carregarEstoque();
}

export type Disponibilidade = {
  /** Fora do site: marcado "acabou" ou sem estoque livre. */
  unavailableFlavors: string[];
  /** Máximo por salgado. Null = sem limite de estoque (controle manual). */
  limites: Record<string, number> | null;
};

/** O que dá para vender agora, no site e no bot. */
export async function getDisponibilidade(tx: Banco = prisma, ignorarPedido?: string): Promise<Disponibilidade> {
  const [manual, controle] = await Promise.all([getUnavailableFlavors(), lerControle(tx)]);
  if (!controle?.porEstoque) return { unavailableFlavors: manual, limites: null };
  const [{ padrao, catalogo, linhas }, produtos] = await Promise.all([
    calcular(tx, controle, ignorarPedido),
    prisma.produto.findMany({ where: { ativo: true }, select: { categoria: true, saboresSugeridos: true, comboItens: true } }),
  ]);
  const nomes = [
    ...linhas.map((linha) => linha.nome),
    ...catalogo.flatMap((sabor) => sabor.apelidos),
    ...produtos.flatMap((produto) => productFlavorNames(produto)),
  ];
  const limites = montarLimites(linhas, padrao, nomes);
  const semEstoque = nomes.filter((nome) => limites[flavorKey(nome)] === 0);
  return { unavailableFlavors: normalizeUnavailableFlavors([...manual, ...semEstoque]), limites };
}

/** Confere sem reservar: para avisar cedo, no carrinho e no resumo. */
export async function conferirEstoque(itens: readonly ItemSabor[]) {
  const { limites } = await getDisponibilidade();
  const falta = faltaNoEstoque(itens, limites, criarPadronizador(await getCatalogoSabores()));
  if (falta) throw new EstoqueError(falta);
}

/**
 * Confere e reserva dentro da transação que grava o pedido. A trava na linha do controle faz dois clientes
 * que fecham juntos passarem um de cada vez: o segundo já enxerga o pedido do primeiro.
 */
export async function reservarEstoque(tx: Banco, itens: readonly ItemSabor[], ignorarPedido?: string) {
  if (!(await lerControle(prisma))?.porEstoque) return;
  await tx.$queryRaw`SELECT 1 FROM "ControleEstoque" WHERE "id" = ${ID} FOR UPDATE`;
  const controle = await tx.controleEstoque.findUnique({ where: { id: ID } });
  if (!controle?.porEstoque) return;
  const { padrao, linhas } = await calcular(tx, controle, ignorarPedido);
  const falta = faltaNoEstoque(itens, montarLimites(linhas, padrao, linhas.map((linha) => linha.nome)), padrao);
  if (falta) throw new EstoqueError(falta);
}

/** Pagamento retomado depois que a reserva venceu: só segue se ainda tiver salgado. */
export async function conferirAntesDePagar(orderId: string) {
  await prisma.$transaction(async (tx) => {
    const order = await tx.order.findUnique({ where: { id: orderId }, include: { items: { select: { selectedItems: true } } } });
    if (!order || (order.status === "PENDING" && seguraAte(order) > new Date())) return;
    await reservarEstoque(tx, order.items.flatMap((item) => (Array.isArray(item.selectedItems) ? (item.selectedItems as ItemSabor[]) : [])), orderId);
  });
}

/** Validade do Pix quando o estoque está limitado. Null = a padrão do Mercado Pago. */
export async function validadeDoPix(criadoEm: Date) {
  if (!(await lerControle(prisma))?.porEstoque) return null;
  const daCriacao = new Date(criadoEm.getTime() + PIX_COM_ESTOQUE_MS);
  // O Mercado Pago exige pelo menos 30 minutos.
  return daCriacao.getTime() > Date.now() + HORA ? daCriacao : new Date(Date.now() + PIX_COM_ESTOQUE_MS);
}
