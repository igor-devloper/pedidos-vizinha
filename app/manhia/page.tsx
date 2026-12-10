import { prisma } from "@/lib/db";
import { getProdutoComboItens } from "@/lib/produtos";
import { getManhiaPassword, isManhiaAuthenticated } from "@/lib/admin-auth";
import { normalizeSaboresList } from "@/lib/sabores";
import { ManhiaLoginForm } from "@/components/manhia-login-form";
import {
  ManhiaAdminDashboard,
  type CupomAdmin,
  type PedidoAdmin,
  type ProductTypeAdmin,
  type ProdutoAdmin,
  type SimpleOrderAdmin,
  type StoreSettingsData,
} from "@/components/manhia-admin-dashboard";
import { getStoreSettings } from "@/lib/business-hours";
import { normalizeUnavailableFlavors } from "@/lib/flavor-availability";
import { processPaidPedidosSideEffects } from "@/lib/pedido-service";
import {
  processPaidCartOrdersSideEffects,
  processReadyCartOrderBalanceCharges,
  serializeCartOrderForAdmin,
} from "@/lib/cart-order-service";
import { normalizeOperationSchedule } from "@/lib/site-config";
import { normalizeStoreSiteTheme } from "@/lib/site-theme";
import { MANHIA_ORDER_HISTORY_QUERY } from "@/lib/order-history";
import { productImageUrl } from "@/lib/product-image";

type ProdutoWithPromocao = Omit<
  Awaited<ReturnType<typeof prisma.produto.findMany>>[number],
  "imagemBase64"
> & {
  emPromocao?: boolean;
  productType?: { name: string } | null;
};

async function getProdutos(): Promise<ProdutoAdmin[]> {
  try {
    const produtos = (await prisma.produto.findMany({
      orderBy: { createdAt: "desc" },
      omit: { imagemBase64: true },
      include: { productType: true },
    })) as ProdutoWithPromocao[];

    return produtos.map((produto) => ({
      id: produto.id,
      slug: produto.slug,
      nome: produto.nome,
      descricao: produto.descricao,
      preco: Number(produto.preco),
      precoConfeiteira: produto.precoConfeiteira === null ? null : Number(produto.precoConfeiteira),
      quantidadeMinimaConfeiteira: produto.quantidadeMinimaConfeiteira,
      ativoConfeiteira: produto.ativoConfeiteira,
      imagemUrl: productImageUrl(produto),
      categoria: produto.categoria as "CENTO" | "LANCHONETE" | "COMBO",
      productTypeId: produto.productTypeId,
      productTypeName: produto.productType?.name || null,
      totalUnidades: produto.totalUnidades,
      maxTiposSalgado: produto.maxTiposSalgado,
      permitePagamentoParcial: produto.permitePagamentoParcial,
      saboresSugeridos: normalizeSaboresList(produto.saboresSugeridos),
      comboItens: getProdutoComboItens(produto as { comboItens?: unknown }),
      emPromocao: Boolean(produto.emPromocao),
      descontoPercentual: Number(produto.descontoPercentual),
      ativo: produto.ativo,
      antecedenciaMinimaHoras: produto.antecedenciaMinimaHoras,
      precisaSelecaoDeTipos: produto.precisaSelecaoDeTipos,
      createdAt: produto.createdAt.toISOString(),
    }));
  } catch (error) {
    console.error("GET produtos manhia page error", error);
    return [];
  }
}

async function getProductTypes(): Promise<ProductTypeAdmin[]> {
  try {
    const types = await prisma.productType.findMany({
      orderBy: { createdAt: "asc" },
      include: { _count: { select: { products: true } } },
    });

    return types.map((type) => ({
      id: type.id,
      name: type.name,
      description: type.description,
      minQuantity: type.minQuantity,
      allowsMultiple: type.allowsMultiple,
      productsCount: type._count.products,
      createdAt: type.createdAt.toISOString(),
    }));
  } catch (error) {
    console.error("GET productTypes manhia page error", error);
    return [];
  }
}

async function getSimpleOrders(): Promise<SimpleOrderAdmin[]> {
  await Promise.allSettled([
    processPaidCartOrdersSideEffects(),
    processReadyCartOrderBalanceCharges(),
    processPaidPedidosSideEffects(),
  ]).then((results) => {
    results.forEach((result, index) => {
      if (result.status === "rejected") {
        console.error("Manhia background side effect failed", {
          operation: ["paid-cart-orders", "ready-balance-charges", "paid-pedidos"][index],
          error: result.reason,
        });
      }
    });
  });

  try {
    const orders = await prisma.order.findMany(MANHIA_ORDER_HISTORY_QUERY);

    return orders.map(serializeCartOrderForAdmin);
  } catch (error) {
    console.error("GET simple orders manhia page error", error);
    return [];
  }
}

async function getPedidos(): Promise<PedidoAdmin[]> {
  try {
    const pedidos = await prisma.pedido.findMany({
      orderBy: { createdAt: "desc" },
      include: { itens: true },
    });

    return pedidos.map((pedido) => ({
      id: pedido.id,
      codigo: pedido.codigo,
      clienteNome: pedido.clienteNome,
      clienteTelefone: pedido.clienteTelefone,
      clienteEmail: pedido.clienteEmail,
      observacoes: pedido.observacoes,
      dataEntrega: pedido.dataEntrega.toISOString(),
      percentualPagamento: pedido.percentualPagamento,
      metodoPagamentoLabel: pedido.metodoPagamentoLabel,
      subtotal: Number(pedido.subtotal),
      taxaValor: Number(pedido.taxaValor),
      totalCobrado: Number(pedido.totalCobrado),
      descontoPercentual: Number(pedido.descontoPercentual),
      descontoValor: Number(pedido.descontoValor),
      cupomCodigoSnapshot: pedido.cupomCodigoSnapshot,
      cupomDivulgadorSnapshot: pedido.cupomDivulgadorSnapshot,
      totalUnidades: pedido.totalUnidades,
      totalTipos: pedido.totalTipos,
      status: pedido.status,
      produtoNomeSnapshot: pedido.produtoNomeSnapshot,
      createdAt: pedido.createdAt.toISOString(),
      notificadoClienteAt: pedido.notificadoClienteAt?.toISOString() || null,
      notificadoVizinhaAt: pedido.notificadoVizinhaAt?.toISOString() || null,
      prontoAt:
        (pedido as { prontoAt?: Date | null }).prontoAt?.toISOString() || null,
      notificadoProntoClienteAt:
        (
          pedido as { notificadoProntoClienteAt?: Date | null }
        ).notificadoProntoClienteAt?.toISOString() || null,
      notificadoToleranciaAt:
        (
          pedido as { notificadoToleranciaAt?: Date | null }
        ).notificadoToleranciaAt?.toISOString() || null,
      impressoAutomaticamenteAt:
        pedido.impressoAutomaticamenteAt?.toISOString() || null,
      provisionAmount: Number(pedido.provisionAmount),
      provisionTransferredAt: pedido.provisionTransferredAt?.toISOString() || null,
      itens: pedido.itens.map((item) => ({
        id: item.id,
        tipo: item.tipo,
        quantidade: item.quantidade,
      })),
    }));
  } catch (error) {
    console.error("GET pedidos manhia page error", error);
    return [];
  }
}

async function getCupons(): Promise<CupomAdmin[]> {
  try {
    const cupons = await prisma.cupomDesconto.findMany({
      orderBy: { createdAt: "desc" },
      include: {
        produto: {
          select: {
            id: true,
            nome: true,
          },
        },
      },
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
      createdAt: cupom.createdAt.toISOString(),
    }));
  } catch (error) {
    console.error("GET cupons manhia page error", error);
    return [];
  }
}

export default async function ManhiaPage() {
  const isConfigured = Boolean(getManhiaPassword());
  const authenticated = await isManhiaAuthenticated();

  if (!authenticated) {
    return <ManhiaLoginForm isConfigured={isConfigured} />;
  }

  const [produtos, pedidos, simpleOrders, productTypes, cupons, settingsRaw] =
    await Promise.all([
      getProdutos(),
      getPedidos(),
      getSimpleOrders(),
      getProductTypes(),
      getCupons(),
      getStoreSettings(),
    ]);

  const initialSettings: StoreSettingsData = {
    isOpen: settingsRaw.isOpen,
    minimumLeadHours: settingsRaw.minimumLeadHours,
    allowMultipleOrdersPerSlot: settingsRaw.allowMultipleOrdersPerSlot,
    operationSchedule: normalizeOperationSchedule(settingsRaw.operationSchedule),
    siteTheme: normalizeStoreSiteTheme(settingsRaw.siteTheme),
    featuredProductId: settingsRaw.featuredProductId,
    motorcycleCourierPhone: settingsRaw.motorcycleCourierPhone,
  };

  return (
    <ManhiaAdminDashboard
      initialProdutos={produtos}
      initialPedidos={pedidos}
      initialSimpleOrders={simpleOrders}
      initialProductTypes={productTypes}
      initialCupons={cupons}
      initialSettings={initialSettings}
      initialUnavailableFlavors={normalizeUnavailableFlavors(settingsRaw.unavailableFlavors)}
    />
  );
}
