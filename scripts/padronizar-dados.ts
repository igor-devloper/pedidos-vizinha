/**
 * Limpeza única dos dados antigos:
 *  1. grava o catálogo de salgados, se ainda não existir;
 *  2. troca os nomes soltos pelos oficiais em pedidos, carrinhos, produtos e esgotados;
 *  3. ajusta os dois produtos à venda (cento e salgadinhos) para a regra de 2 tipos por lote;
 *  4. apaga em definitivo os produtos desativados. Os pedidos ficam, só sem o vínculo.
 *
 * Só mostra o que faria:   npx tsx scripts/padronizar-dados.ts
 * Grava de verdade:        npx tsx scripts/padronizar-dados.ts --aplicar
 *
 * Antes de gravar, salva em backups/ tudo que vai mudar. Rode depois da migração
 * 20261223230000 E de publicar o código novo: a versão antiga do site quebra com pedido sem produto.
 */
import { mkdirSync, writeFileSync } from "node:fs";

import { PrismaClient, type Prisma } from "@prisma/client";

import { NOME_CENTO } from "@/lib/painel/nomes";
import { normalizeComboItens } from "@/lib/produtos";
import { criarPadronizador, SABORES_PADRAO, type SaborCatalogo } from "@/lib/sabores-catalogo";

const aplicar = process.argv.includes("--aplicar");
const prisma = new PrismaClient();
const igual = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Produtos à venda e como passam a ser. O slug não muda, para os links já enviados continuarem valendo. */
const PRODUTOS: Record<string, Prisma.ProdutoUpdateInput> = {
  "cento-meio-de-fritos-ou-de-forno": {
    nome: NOME_CENTO,
    descricao: "Você escolhe a quantidade, a partir de 50, e os salgados: até 2 tipos no meio cento e 4 no cento.",
    maxTiposSalgado: 2,
  },
  salgadinhos: { descricao: "30 salgados, com até 2 tipos à sua escolha.", maxTiposSalgado: 2 },
};

async function main() {
  const [salvos, produtos, itens, pedidoItens, carrinho, loja, cupons] = await Promise.all([
    prisma.sabor.findMany({ orderBy: { ordem: "asc" } }),
    prisma.produto.findMany(),
    prisma.orderItem.findMany({ select: { id: true, productId: true, selectedItems: true } }),
    prisma.pedidoItem.findMany({ select: { id: true, tipo: true } }),
    prisma.cartItem.findMany({ select: { id: true, selectedItems: true } }),
    prisma.storeSettings.findUnique({ where: { id: "singleton" }, select: { unavailableFlavors: true, featuredProductId: true } }),
    prisma.cupomDesconto.findMany(),
  ]);
  const pedidosSimples = await prisma.pedido.findMany({ select: { id: true, produtoId: true } });
  const catalogo: SaborCatalogo[] = salvos.length
    ? salvos.map((sabor) => ({ ...sabor, preparo: sabor.preparo === "FORNO" ? ("FORNO" as const) : ("FRITO" as const) }))
    : SABORES_PADRAO;
  const padrao = criarPadronizador(catalogo);

  const trocas = new Map<string, number>();
  const semPadrao = new Map<string, number>();
  const anotar = (nome: string) => {
    const oficial = padrao.nomeOficial(nome);
    if (!padrao.buscar(nome)) semPadrao.set(nome, (semPadrao.get(nome) ?? 0) + 1);
    else if (oficial !== nome) trocas.set(`${nome} -> ${oficial}`, (trocas.get(`${nome} -> ${oficial}`) ?? 0) + 1);
  };
  const mudancasDeItens = <T extends { id: string; selectedItems: Prisma.JsonValue }>(lista: T[]) =>
    lista.flatMap((item) => {
      if (!Array.isArray(item.selectedItems) || item.selectedItems.length === 0) return [];
      for (const sabor of item.selectedItems as { tipo?: unknown }[]) if (typeof sabor?.tipo === "string") anotar(sabor.tipo);
      const novo = padrao.itens(item.selectedItems);
      // Nunca troca se a soma mudar: seria sinal de dado que este script não entende.
      const soma = (valor: { quantidade?: unknown }[]) => valor.reduce((total, sabor) => total + Number(sabor?.quantidade ?? 0), 0);
      if (soma(novo) !== soma(item.selectedItems as { quantidade?: unknown }[])) {
        console.warn(`  Item ${item.id} ignorado: a soma dos salgados mudaria.`);
        return [];
      }
      return igual(novo, item.selectedItems) ? [] : [{ id: item.id, selectedItems: novo }];
    });

  const novosItens = mudancasDeItens(itens);
  const novosCarrinhos = mudancasDeItens(carrinho);
  const novosPedidoItens = pedidoItens.flatMap((item) => {
    anotar(item.tipo);
    const tipo = padrao.nomeOficial(item.tipo);
    return tipo === item.tipo ? [] : [{ id: item.id, tipo }];
  });

  const ativos = produtos.filter((produto) => produto.ativo);
  const excluir = produtos.filter((produto) => !produto.ativo);
  const idsExcluir = new Set(excluir.map((produto) => produto.id));
  const novosProdutos = ativos.map((produto) => ({
    produto,
    data: {
      ...PRODUTOS[produto.slug],
      saboresSugeridos: PRODUTOS[produto.slug] ? catalogo.map((sabor) => sabor.nome) : padrao.lista(produto.saboresSugeridos),
      comboItens: normalizeComboItens(produto.comboItens).map((item) => ({ ...item, nome: padrao.nomeOficial(item.nome) })),
    } satisfies Prisma.ProdutoUpdateInput,
  }));
  const esgotados = padrao.lista(loja?.unavailableFlavors ?? []);
  const tiraDestaque = Boolean(loja?.featuredProductId && idsExcluir.has(loja.featuredProductId));

  console.log(`Catálogo: ${salvos.length ? "já existe" : `grava ${catalogo.length} salgados`}`);
  console.log("Nomes trocados:");
  for (const [troca, vezes] of [...trocas].sort((a, b) => b[1] - a[1])) console.log(`  ${troca} (${vezes}x)`);
  if (semPadrao.size) console.log("Nomes que ficam como estão (junte em Painel > Salgados):");
  for (const [nome, vezes] of semPadrao) console.log(`  ${nome} (${vezes}x)`);
  console.log(`Registros: ${novosItens.length} itens de pedido, ${novosPedidoItens.length} de pedidos antigos, ${novosCarrinhos.length} de carrinho`);
  for (const { produto, data } of novosProdutos) {
    console.log(`Produto à venda: ${produto.nome} -> ${data.nome ?? produto.nome}, até ${data.maxTiposSalgado ?? produto.maxTiposSalgado} tipos por ${produto.totalUnidades}, ${data.saboresSugeridos.length} salgados`);
  }
  console.log(`Esgotados: ${esgotados.join(", ") || "nenhum"}`);
  console.log(`Produtos que serão EXCLUÍDOS (${excluir.length}):`);
  for (const produto of excluir) {
    const pedidos = itens.filter((item) => item.productId === produto.id).length + pedidosSimples.filter((item) => item.produtoId === produto.id).length;
    const comCupom = cupons.filter((cupom) => cupom.produtoId === produto.id).length;
    console.log(`  ${produto.nome}: ${pedidos} vendas ficam sem vínculo${comCupom ? `, ${comCupom} cupons também são excluídos` : ""}`);
  }
  if (tiraDestaque) console.log("O destaque do site aponta para um deles e será limpo.");

  if (!aplicar) {
    console.log("\nNada foi gravado. Para gravar, rode de novo com --aplicar.");
    return;
  }

  mkdirSync("backups", { recursive: true });
  const arquivo = `backups/padronizacao-${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
  writeFileSync(arquivo, JSON.stringify({ produtos, itens, pedidoItens, pedidosSimples, carrinho, loja, cupons }));
  console.log(`\nBackup salvo em ${arquivo}`);

  await prisma.$transaction(
    async (tx) => {
      if (!salvos.length) {
        await tx.sabor.createMany({ data: catalogo.map(({ nome, preparo, apelidos, ordem }) => ({ nome, preparo, apelidos, ordem })) });
      }
      for (const { id, selectedItems } of novosItens) await tx.orderItem.update({ where: { id }, data: { selectedItems }, select: { id: true } });
      for (const { id, selectedItems } of novosCarrinhos) await tx.cartItem.updateMany({ where: { id }, data: { selectedItems } });
      for (const { id, tipo } of novosPedidoItens) await tx.pedidoItem.update({ where: { id }, data: { tipo }, select: { id: true } });
      for (const { produto, data } of novosProdutos) await tx.produto.update({ where: { id: produto.id }, data, select: { id: true } });
      if (loja) {
        await tx.storeSettings.update({
          where: { id: "singleton" },
          data: { unavailableFlavors: esgotados, ...(tiraDestaque ? { featuredProductId: null } : {}) },
          select: { id: true },
        });
      }
      await tx.produto.deleteMany({ where: { id: { in: [...idsExcluir] }, ativo: false } });
    },
    { timeout: 120_000, maxWait: 20_000 },
  );
  const [pedidos, simples, restantes] = await Promise.all([prisma.order.count(), prisma.pedido.count(), prisma.produto.count()]);
  console.log(`Pronto. ${pedidos} pedidos do carrinho e ${simples} antigos continuam no banco; ${restantes} produtos no cadastro.`);
}

main()
  .catch((erro) => {
    console.error(erro);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
