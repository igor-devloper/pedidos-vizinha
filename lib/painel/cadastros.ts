import type { Prisma } from "@prisma/client";

import { normalizarBairros, type BairroEntrega } from "@/lib/delivery";
import { getStoreSettings } from "@/lib/business-hours";
import { prisma } from "@/lib/db";
import { normalizeUnavailableFlavors } from "@/lib/flavor-availability";
import { productImageUrl } from "@/lib/product-image";
import { getProdutoComboItens } from "@/lib/produtos";
import { normalizeSaboresList } from "@/lib/sabores";
import { faltaMigracao } from "@/lib/sabores-service";
import { normalizeOperationSchedule, type OperationSchedule } from "@/lib/site-config";
import { normalizeStoreSiteTheme, type StoreSiteTheme } from "@/lib/site-theme";
import type { CupomPainel, ProdutoPainel, RotaPainel } from "@/lib/painel/tipos";

export const PRODUTO_DO_PAINEL = {
  omit: { imagemBase64: true },
  include: { productType: true },
} satisfies Prisma.ProdutoDefaultArgs;

type ProdutoDoBanco = Prisma.ProdutoGetPayload<typeof PRODUTO_DO_PAINEL>;

export function produtoParaPainel(produto: ProdutoDoBanco): ProdutoPainel {
  return {
    id: produto.id,
    slug: produto.slug,
    nome: produto.nome,
    descricao: produto.descricao,
    preco: Number(produto.preco),
    precoConfeiteira: produto.precoConfeiteira === null ? null : Number(produto.precoConfeiteira),
    quantidadeMinimaConfeiteira: produto.quantidadeMinimaConfeiteira,
    ativoConfeiteira: produto.ativoConfeiteira,
    imagemUrl: productImageUrl(produto),
    categoria: produto.categoria,
    tipoId: produto.productTypeId,
    tipoNome: produto.productType?.name ?? null,
    minimoPorPedido: produto.productType?.allowsMultiple ? produto.productType.minQuantity : null,
    totalUnidades: produto.totalUnidades,
    maxTiposSalgado: produto.maxTiposSalgado,
    permitePagamentoParcial: produto.permitePagamentoParcial,
    saboresSugeridos: normalizeSaboresList(produto.saboresSugeridos),
    comboItens: getProdutoComboItens(produto),
    emPromocao: produto.emPromocao,
    descontoPercentual: Number(produto.descontoPercentual),
    ativo: produto.ativo,
    antecedenciaMinimaHoras: produto.antecedenciaMinimaHoras,
    precisaSelecaoDeTipos: produto.precisaSelecaoDeTipos,
  };
}

export async function carregarProdutosPainel() {
  const produtos = await prisma.produto.findMany({
    ...PRODUTO_DO_PAINEL,
    orderBy: [{ ativo: "desc" }, { createdAt: "asc" }],
  });
  return produtos.map(produtoParaPainel);
}

/**
 * O "tipo" do produto só guarda a quantidade mínima por pedido. O painel pergunta a quantidade e
 * reaproveita (ou cria) o tipo certo, para ninguém precisar cadastrar tipo à mão.
 */
export async function tipoParaMinimo(minimo: number, tipoAtualId?: string | null) {
  const servem = await prisma.productType.findMany({
    where: { minQuantity: minimo, allowsMultiple: true },
    orderBy: { createdAt: "asc" },
    select: { id: true },
  });
  const tipo = servem.find((item) => item.id === tipoAtualId) ?? servem[0];
  if (tipo) return tipo.id;
  const criado = await prisma.productType.create({
    data: { name: minimo === 1 ? "Avulso" : `A partir de ${minimo}`, minQuantity: minimo, allowsMultiple: true },
    select: { id: true },
  });
  return criado.id;
}

export async function carregarCuponsPainel(): Promise<CupomPainel[]> {
  const cupons = await prisma.cupomDesconto.findMany({
    orderBy: { createdAt: "desc" },
    include: { produto: { select: { nome: true } } },
  });
  return cupons.map((cupom) => ({
    id: cupom.id,
    codigo: cupom.codigo,
    produtoId: cupom.produtoId,
    produtoNome: cupom.produto.nome,
    divulgadorNome: cupom.divulgadorNome,
    divulgadorContato: cupom.divulgadorContato,
    descricao: cupom.descricao,
    descontoPercentual: Number(cupom.descontoPercentual),
    ativo: cupom.ativo,
  }));
}

export type ConfiguracoesPainel = {
  isOpen: boolean;
  minimumLeadHours: number;
  allowMultipleOrdersPerSlot: boolean;
  operationSchedule: OperationSchedule;
  siteTheme: StoreSiteTheme;
  featuredProductId: string | null;
  motorcycleCourierPhone: string | null;
  deliveryAreas: BairroEntrega[];
};

export async function carregarConfiguracoesPainel() {
  const loja = await getStoreSettings();
  const configuracoes: ConfiguracoesPainel = {
    isOpen: loja.isOpen,
    minimumLeadHours: loja.minimumLeadHours,
    allowMultipleOrdersPerSlot: loja.allowMultipleOrdersPerSlot,
    operationSchedule: normalizeOperationSchedule(loja.operationSchedule),
    siteTheme: normalizeStoreSiteTheme(loja.siteTheme),
    featuredProductId: loja.featuredProductId,
    motorcycleCourierPhone: loja.motorcycleCourierPhone,
    deliveryAreas: normalizarBairros(loja.deliveryAreas),
  };
  return { configuracoes, esgotados: normalizeUnavailableFlavors(loja.unavailableFlavors) };
}

/** Últimos envios de rota ao motoboy. Lista vazia enquanto a tabela não existir. */
export async function carregarRotasPainel(): Promise<RotaPainel[]> {
  try {
    const rotas = await prisma.rotaMotoboy.findMany({ orderBy: { createdAt: "desc" }, take: 60 });
    return rotas.map((rota) => ({
      id: rota.id,
      dia: rota.dia,
      telefone: rota.telefone,
      pedidos: rota.orderIds.length,
      criadaEm: rota.createdAt.toISOString(),
    }));
  } catch (error) {
    if (faltaMigracao(error)) return [];
    throw error;
  }
}
