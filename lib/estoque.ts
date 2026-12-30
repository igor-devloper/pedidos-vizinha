import { flavorKey } from "@/lib/flavor-availability";
import type { ItemSabor, Padronizador, SaborCatalogo } from "@/lib/sabores-catalogo";

// Conta do estoque: tem agora = contado − o que ficou pronto depois; livre = tem agora − o que falta fazer. Nada é "baixado" do número contado, então
// cancelar, editar ou voltar a etapa de um pedido já corrige a conta sozinho.

export type PedidoNoEstoque = {
  id: string;
  situacao: "PENDENTE" | "PAGO" | "PRONTO" | "ENTREGUE";
  criadoEm: Date;
  /** Dia combinado (AAAA-MM-DD). */
  dia: string | null;
  prontoEm: Date | null;
  /** Sem pagamento, segura o estoque só até aqui. */
  seguraAte: Date;
  itens: ItemSabor[];
};

export type Contagem = { nome: string; quantidade: number; contadoEm: Date };

export type LinhaEstoque = {
  nome: string;
  contado: number | null;
  contadoEm: string | null;
  /** O que sobrou da contagem depois do que já ficou pronto. Null = sem contagem. */
  tem: number | null;
  /** Pago e ainda por fazer. */
  encomendas: number;
  /** Ficou pronto depois da contagem: já saiu deste estoque. */
  prontos: number;
  /** Pix ou cartão em aberto. */
  aguardando: number;
  /** Encomendas para depois da data escolhida, feitas antes de ligar o estoque: não descontam. */
  paraDepois: number;
  /** Quanto ainda dá para vender. Negativo = já vendeu mais do que tem. */
  livre: number;
};

export function calcularEstoque({
  catalogo,
  padrao,
  contagens,
  pedidos,
  ate,
  desde,
  agora,
}: {
  catalogo: readonly SaborCatalogo[];
  padrao: Padronizador;
  contagens: readonly Contagem[];
  pedidos: readonly PedidoNoEstoque[];
  /** As encomendas até este dia saem do estoque contado. */
  ate: string;
  /** Quando o controle foi ligado: tudo que entra depois desconta, seja para que dia for. */
  desde: Date;
  agora: Date;
}): LinhaEstoque[] {
  const contado = new Map(contagens.map((item) => [flavorKey(padrao.nomeOficial(item.nome)), item]));
  const linhas = new Map<string, LinhaEstoque>();
  const linha = (nome: string) => {
    const chave = flavorKey(nome);
    const atual = linhas.get(chave);
    if (atual) return atual;
    const contagem = contado.get(chave);
    const nova: LinhaEstoque = {
      nome,
      contado: contagem?.quantidade ?? null,
      contadoEm: contagem?.contadoEm.toISOString() ?? null,
      tem: null,
      encomendas: 0,
      prontos: 0,
      aguardando: 0,
      paraDepois: 0,
      livre: 0,
    };
    linhas.set(chave, nova);
    return nova;
  };
  for (const sabor of catalogo) linha(sabor.nome);

  for (const pedido of pedidos) {
    if (pedido.situacao === "PENDENTE" && pedido.seguraAte <= agora) continue;
    const paraDepois = pedido.criadoEm < desde && pedido.dia !== null && pedido.dia > ate;
    for (const item of pedido.itens) {
      const destino = linha(padrao.nomeOficial(item.tipo));
      if (pedido.situacao === "PRONTO" || pedido.situacao === "ENTREGUE") {
        // Pronto antes da contagem já não estava na prateleira quando ela foi feita.
        const contagem = contado.get(flavorKey(destino.nome));
        if (!paraDepois && pedido.prontoEm && contagem && pedido.prontoEm > contagem.contadoEm) destino.prontos += item.quantidade;
      } else if (paraDepois) destino.paraDepois += item.quantidade;
      else if (pedido.situacao === "PAGO") destino.encomendas += item.quantidade;
      else destino.aguardando += item.quantidade;
    }
  }

  for (const item of linhas.values()) {
    // Saiu mais do que foi contado: a prateleira está vazia, não negativa.
    item.tem = item.contado === null ? null : Math.max(0, item.contado - item.prontos);
    item.livre = (item.tem ?? 0) - item.encomendas - item.aguardando;
  }
  return [...linhas.values()];
}

/** Quanto pode ser vendido de cada nome (oficial, apelido ou nome solto de produto). */
export type Limites = Record<string, number>;

export function montarLimites(linhas: readonly LinhaEstoque[], padrao: Padronizador, nomes: readonly string[]): Limites {
  const livre = new Map(linhas.map((linha) => [flavorKey(linha.nome), Math.max(0, linha.livre)]));
  return Object.fromEntries(nomes.map((nome) => [flavorKey(nome), livre.get(flavorKey(padrao.nomeOficial(nome))) ?? 0]));
}

export class EstoqueError extends Error {}

/** Mensagem para o cliente quando a escolha passa do que tem, ou null. */
export function faltaNoEstoque(itens: readonly ItemSabor[], limites: Limites | null, padrao: Padronizador) {
  if (!limites) return null;
  for (const item of padrao.itens(itens)) {
    const livre = limites[flavorKey(item.tipo)] ?? 0;
    if (item.quantidade <= livre) continue;
    return livre > 0
      ? `Só temos ${livre} de ${item.tipo} agora, e você escolheu ${item.quantidade}. Diminua ou complete com outro sabor.`
      : `${item.tipo} acabou. Escolha outro sabor.`;
  }
  return null;
}
