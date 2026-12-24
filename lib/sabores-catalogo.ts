import { flavorKey } from "@/lib/flavor-availability";

/**
 * Catálogo único de salgados. Cada salgado tem UM nome oficial e os apelidos que já apareceram em
 * pedidos antigos, no bot ou digitados no cadastro. Tudo que soma salgado (produção, kanban, análise)
 * passa por aqui, para "Pastel Frito de carne" e "Pastel frito" contarem como a mesma coisa.
 *
 * O catálogo vivo fica na tabela Sabor e é editado em Painel > Sabores. A lista abaixo é o ponto de
 * partida e o plano B enquanto a tabela estiver vazia.
 */
export const PREPAROS = ["FRITO", "FORNO"] as const;
export type Preparo = (typeof PREPAROS)[number];
export const PREPARO_LABEL: Record<Preparo, string> = { FRITO: "Fritos", FORNO: "De forno" };

export type SaborCatalogo = {
  id: string;
  nome: string;
  preparo: Preparo;
  apelidos: string[];
  ordem: number;
};

type SaborBase = Omit<SaborCatalogo, "id" | "ordem">;

export const SABORES_PADRAO: SaborCatalogo[] = (
  [
    { nome: "Coxinha", preparo: "FRITO", apelidos: ["Coxinha de frango"] },
    { nome: "Bolinha de queijo", preparo: "FRITO", apelidos: [] },
    { nome: "Risole misto", preparo: "FRITO", apelidos: ["Risole"] },
    { nome: "Enroladinho de salsicha", preparo: "FRITO", apelidos: ["Enroladinho"] },
    { nome: "Pastel frito", preparo: "FRITO", apelidos: ["Pastel frito de carne", "Pastel de carne"] },
    {
      nome: "Pastel frito doce",
      preparo: "FRITO",
      apelidos: ["Paste frito doce", "Pastel frito doce de carne", "Pastel frito açucarado", "Pastel de carne açucarado"],
    },
    { nome: "Churros", preparo: "FRITO", apelidos: ["Churro"] },
    { nome: "Empada de frango", preparo: "FORNO", apelidos: [] },
    { nome: "Empada doce", preparo: "FORNO", apelidos: [] },
    { nome: "Empada de queijo", preparo: "FORNO", apelidos: [] },
    { nome: "Pastel de forno", preparo: "FORNO", apelidos: ["Pastel de forno de frango"] },
    { nome: "Pastel de forno de queijo", preparo: "FORNO", apelidos: [] },
    { nome: "Pão delícia", preparo: "FORNO", apelidos: [] },
  ] satisfies SaborBase[]
).map((sabor, ordem) => ({ ...sabor, id: `padrao-${ordem}`, ordem }));

export type ItemSabor = { tipo: string; quantidade: number };

export function criarPadronizador(catalogo: readonly SaborCatalogo[]) {
  const porChave = new Map<string, SaborCatalogo>();
  // O nome oficial sempre ganha de um apelido igual cadastrado em outro salgado.
  for (const sabor of catalogo) for (const apelido of sabor.apelidos) porChave.set(flavorKey(apelido), sabor);
  for (const sabor of catalogo) porChave.set(flavorKey(sabor.nome), sabor);

  const buscar = (nome: string) => porChave.get(flavorKey(nome)) ?? null;
  const nomeOficial = (nome: string) => buscar(nome)?.nome ?? nome.trim().replace(/\s+/g, " ");

  return {
    buscar,
    nomeOficial,
    /** Lista de nomes sem repetição, já com o nome oficial. */
    lista(nomes: readonly string[]) {
      const vistos = new Map<string, string>();
      for (const nome of nomes) {
        const oficial = nomeOficial(nome);
        const chave = flavorKey(oficial);
        if (chave && !vistos.has(chave)) vistos.set(chave, oficial);
      }
      return [...vistos.values()];
    },
    /** Itens escolhidos com nome oficial, somando os que viraram o mesmo salgado. */
    itens(valor: unknown): ItemSabor[] {
      if (!Array.isArray(valor)) return [];
      const soma = new Map<string, ItemSabor>();
      for (const bruto of valor) {
        if (!bruto || typeof bruto !== "object") continue;
        const { tipo, quantidade } = bruto as { tipo?: unknown; quantidade?: unknown };
        const unidades = Number(quantidade);
        if (typeof tipo !== "string" || !tipo.trim() || !Number.isFinite(unidades) || unidades <= 0) continue;
        const oficial = nomeOficial(tipo);
        const chave = flavorKey(oficial);
        const atual = soma.get(chave);
        if (atual) atual.quantidade += unidades;
        else soma.set(chave, { tipo: oficial, quantidade: unidades });
      }
      return [...soma.values()];
    },
  };
}

export type Padronizador = ReturnType<typeof criarPadronizador>;

export const padronizadorPadrao = criarPadronizador(SABORES_PADRAO);

/**
 * Carrinhos e conversas abertos antes da padronização ainda trazem o nome antigo. Se o nome não está
 * na lista do produto mas o salgado oficial está, usa o que o produto aceita.
 */
export function ajustarAoProduto(itens: unknown, saboresDoProduto: readonly string[]) {
  if (!Array.isArray(itens) || saboresDoProduto.length === 0) return itens;
  const aceitos = new Map(saboresDoProduto.map((nome) => [flavorKey(nome), nome]));
  const porOficial = new Map(saboresDoProduto.map((nome) => [flavorKey(padronizadorPadrao.nomeOficial(nome)), nome]));
  return itens.map((item) => {
    if (!item || typeof item !== "object" || typeof (item as ItemSabor).tipo !== "string") return item;
    const { tipo } = item as ItemSabor;
    if (!tipo.trim() || aceitos.has(flavorKey(tipo))) return item;
    const equivalente = porOficial.get(flavorKey(padronizadorPadrao.nomeOficial(tipo)));
    return equivalente ? { ...item, tipo: equivalente } : item;
  });
}
