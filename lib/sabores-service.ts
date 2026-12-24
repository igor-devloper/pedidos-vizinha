import { Prisma } from "@prisma/client";

import { prisma } from "@/lib/db";
import { flavorKey } from "@/lib/flavor-availability";
import { normalizeComboItens } from "@/lib/produtos";
import { criarPadronizador, SABORES_PADRAO, type Preparo, type SaborCatalogo } from "@/lib/sabores-catalogo";

export const AVISO_MIGRACAO =
  "Falta atualizar o banco para salvar isso. Aplique o arquivo da migração 20261223230000_catalogo_sabores_e_exclusao_de_produtos.";

/** Tabela ainda não criada: o código novo pode estar no ar antes da migração. */
export function faltaMigracao(error: unknown) {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2021";
}

export class SaborError extends Error {}

function serializar(sabor: { id: string; nome: string; preparo: string; apelidos: string[]; ordem: number }): SaborCatalogo {
  return { ...sabor, preparo: sabor.preparo === "FORNO" ? "FORNO" : "FRITO" };
}

export async function getCatalogoSabores(): Promise<SaborCatalogo[]> {
  try {
    const sabores = await prisma.sabor.findMany({
      orderBy: [{ ordem: "asc" }, { nome: "asc" }],
      select: { id: true, nome: true, preparo: true, apelidos: true, ordem: true },
    });
    return sabores.length ? sabores.map(serializar) : SABORES_PADRAO;
  } catch (error) {
    if (faltaMigracao(error)) return SABORES_PADRAO;
    throw error;
  }
}

/** Primeira gravação: transforma a lista padrão em registros editáveis. */
async function garantirCatalogo() {
  if ((await prisma.sabor.count()) > 0) return;
  await prisma.sabor.createMany({
    data: SABORES_PADRAO.map(({ nome, preparo, apelidos, ordem }) => ({ nome, preparo, apelidos, ordem })),
    skipDuplicates: true,
  });
}

/** Leva os nomes oficiais para os produtos e para a lista de esgotados. */
async function propagarNomes(tx: Prisma.TransactionClient, catalogo: SaborCatalogo[]) {
  const padrao = criarPadronizador(catalogo);
  const produtos = await tx.produto.findMany({ select: { id: true, saboresSugeridos: true, comboItens: true } });
  for (const produto of produtos) {
    const sabores = padrao.lista(produto.saboresSugeridos);
    const combo = normalizeComboItens(produto.comboItens).map((item) => ({ ...item, nome: padrao.nomeOficial(item.nome) }));
    if (
      JSON.stringify(sabores) !== JSON.stringify(produto.saboresSugeridos) ||
      JSON.stringify(combo) !== JSON.stringify(normalizeComboItens(produto.comboItens))
    ) {
      await tx.produto.update({ where: { id: produto.id }, data: { saboresSugeridos: sabores, comboItens: combo }, select: { id: true } });
    }
  }
  const loja = await tx.storeSettings.findUnique({ where: { id: "singleton" }, select: { unavailableFlavors: true } });
  if (loja) {
    await tx.storeSettings.update({
      where: { id: "singleton" },
      data: { unavailableFlavors: padrao.lista(loja.unavailableFlavors) },
      select: { id: true },
    });
  }
}

function limparApelidos(nome: string, apelidos: readonly string[]) {
  const vistos = new Set([flavorKey(nome)]);
  return apelidos
    .map((apelido) => apelido.trim().replace(/\s+/g, " "))
    .filter((apelido) => {
      const chave = flavorKey(apelido);
      if (!chave || vistos.has(chave)) return false;
      vistos.add(chave);
      return true;
    });
}

export type SaborInput = { nome: string; preparo: Preparo; apelidos: string[] };

export async function salvarSabor(id: string | null, input: SaborInput) {
  const nome = input.nome.trim().replace(/\s+/g, " ");
  if (nome.length < 2) throw new SaborError("Informe o nome do salgado.");
  await garantirCatalogo();

  return prisma.$transaction(async (tx) => {
    const todos = await tx.sabor.findMany();
    // O id pode ser o da lista padrão (antes da primeira gravação): localiza pelo nome dela.
    const nomePadrao = SABORES_PADRAO.find((sabor) => sabor.id === id)?.nome;
    const atual = id ? todos.find((sabor) => sabor.id === id || sabor.nome === nomePadrao) : null;
    if (id && !atual) throw new SaborError("Esse salgado não existe mais. Atualize a página.");

    // Trocou o nome? O antigo vira apelido, para os pedidos já feitos continuarem somando aqui.
    const apelidos = limparApelidos(nome, atual ? [...input.apelidos, atual.nome] : input.apelidos);
    const chaves = new Map([nome, ...apelidos].map((valor) => [flavorKey(valor), valor]));
    for (const outro of todos) {
      if (outro.id === atual?.id) continue;
      const repetido = [outro.nome, ...outro.apelidos].find((valor) => chaves.has(flavorKey(valor)));
      if (repetido) throw new SaborError(`"${repetido}" já pertence a ${outro.nome}. Use "Juntar" para unir os dois.`);
    }

    const data = { nome, preparo: input.preparo, apelidos };
    if (atual) await tx.sabor.update({ where: { id: atual.id }, data });
    else await tx.sabor.create({ data: { ...data, ordem: Math.max(-1, ...todos.map((sabor) => sabor.ordem)) + 1 } });

    const catalogo = (await tx.sabor.findMany({ orderBy: [{ ordem: "asc" }, { nome: "asc" }] })).map(serializar);
    await propagarNomes(tx, catalogo);
    return catalogo;
  });
}

/** Dois cadastros da mesma coisa: `nome` (e tudo que contava nele) passa a contar em `destinoNome`. */
export async function juntarSabor(nome: string, destinoNome: string) {
  await garantirCatalogo();
  return prisma.$transaction(async (tx) => {
    const todos = await tx.sabor.findMany();
    const destino = todos.find((sabor) => flavorKey(sabor.nome) === flavorKey(destinoNome));
    if (!destino) throw new SaborError("Escolha em qual salgado juntar.");
    const origem = todos.find((sabor) => flavorKey(sabor.nome) === flavorKey(nome));
    if (origem?.id === destino.id) throw new SaborError("Escolha um salgado diferente.");
    if (origem) await tx.sabor.delete({ where: { id: origem.id } });
    await tx.sabor.update({
      where: { id: destino.id },
      data: { apelidos: limparApelidos(destino.nome, [...destino.apelidos, nome, ...(origem?.apelidos ?? [])]) },
    });
    const catalogo = (await tx.sabor.findMany({ orderBy: [{ ordem: "asc" }, { nome: "asc" }] })).map(serializar);
    await propagarNomes(tx, catalogo);
    return catalogo;
  });
}

export async function excluirSabor(id: string) {
  await garantirCatalogo();
  return prisma.$transaction(async (tx) => {
    const nomePadrao = SABORES_PADRAO.find((sabor) => sabor.id === id)?.nome;
    const sabor = await tx.sabor.findFirst({ where: nomePadrao ? { nome: nomePadrao } : { id } });
    if (!sabor) throw new SaborError("Esse salgado não existe mais. Atualize a página.");
    const produtos = await tx.produto.findMany({ select: { id: true, nome: true, saboresSugeridos: true, comboItens: true } });
    const chave = flavorKey(sabor.nome);
    const combo = produtos.find((produto) => normalizeComboItens(produto.comboItens).some((item) => flavorKey(item.nome) === chave));
    if (combo) throw new SaborError(`${sabor.nome} faz parte do combo ${combo.nome}. Tire do combo antes de excluir.`);
    for (const produto of produtos) {
      const restantes = produto.saboresSugeridos.filter((nome) => flavorKey(nome) !== chave);
      if (restantes.length !== produto.saboresSugeridos.length) {
        await tx.produto.update({ where: { id: produto.id }, data: { saboresSugeridos: restantes }, select: { id: true } });
      }
    }
    await tx.sabor.delete({ where: { id: sabor.id } });
    return (await tx.sabor.findMany({ orderBy: [{ ordem: "asc" }, { nome: "asc" }] })).map(serializar);
  });
}
