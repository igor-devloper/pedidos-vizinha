import type { ItemSabor } from "@/lib/sabores-catalogo";

/** Etapas do pedido no painel, na ordem em que acontecem. */
export const ETAPAS = ["PENDENTE", "PAGO", "PRONTO", "ENTREGUE"] as const;
export type StatusPainel = (typeof ETAPAS)[number] | "CANCELADO";

export const STATUS_LABEL: Record<StatusPainel, string> = {
  PENDENTE: "Aguardando pagamento",
  PAGO: "Para preparar",
  PRONTO: "Pronto",
  ENTREGUE: "Entregue",
  CANCELADO: "Cancelado",
};

export type ItemPainel = {
  id: string;
  /** null quando o produto foi excluído do cadastro. */
  produtoId: string | null;
  nome: string;
  /** Preenchido quando o nome gravado na venda era outro. */
  nomeNaVenda: string | null;
  quantidade: number;
  unidades: number;
  precoUnitario: number;
  subtotal: number;
  sabores: ItemSabor[];
};

export type PedidoPainel = {
  /** Identifica o pedido nas duas tabelas: "c:<id>" (carrinho) ou "s:<id>" (pedido simples antigo). */
  chave: string;
  id: string;
  origem: "SITE" | "WHATSAPP" | "PAINEL";
  codigo: string;
  status: StatusPainel;
  confeiteira: boolean;
  cliente: string;
  telefone: string | null;
  email: string | null;
  observacoes: string | null;
  criadoEm: string;
  /** Data e hora combinadas, no horário da loja: "2026-12-24" e "17:00". */
  dia: string | null;
  hora: string | null;
  entrega: {
    endereco: string;
    referencia: string | null;
    bairro: string | null;
    mapsUrl: string | null;
    taxa: number;
    taxaCombinada: boolean;
  } | null;
  /** Valores sem a taxa do Mercado Pago, menos os que dizem "ComTaxa". */
  pagamento: {
    forma: string;
    percentual: number;
    total: number;
    /** O que já entrou de verdade (zero enquanto o pagamento está pendente). */
    pago: number;
    /** O mesmo valor como está no comprovante do cliente. */
    pagoComTaxa: number;
    /** Valor da primeira cobrança, paga ou não. */
    cobrado: number;
    cobradoComTaxa: number;
    taxaPercentual: number;
    saldo: number;
    /** A parte que não entrou na primeira cobrança (0 = cobrado inteiro ou já recebida). */
    segundaMetade: number;
    saldoPagoEm: string | null;
    /** Segunda metade marcada à mão no painel: dá para desmarcar. */
    saldoManual: boolean;
    cobrancaSaldoEm: string | null;
    cupom: string | null;
  };
  itens: ItemPainel[];
  avisos: {
    cliente: string | null;
    loja: string | null;
    pronto: string | null;
    motoboy: string | null;
    impresso: string | null;
  };
  provisao: { valor: number; repassadaEm: string | null };
};

export type ProdutoPainel = {
  id: string;
  slug: string;
  nome: string;
  descricao: string;
  preco: number;
  precoConfeiteira: number | null;
  quantidadeMinimaConfeiteira: number | null;
  ativoConfeiteira: boolean;
  imagemUrl: string;
  categoria: "CENTO" | "LANCHONETE" | "COMBO";
  tipoId: string | null;
  tipoNome: string | null;
  /** Mínimo quando o cliente escolhe a quantidade (ex.: 50 em 50). null = vende a porção fechada. */
  minimoPorPedido: number | null;
  totalUnidades: number;
  maxTiposSalgado: number;
  permitePagamentoParcial: boolean;
  saboresSugeridos: string[];
  comboItens: { nome: string; quantidade: number }[];
  emPromocao: boolean;
  descontoPercentual: number;
  ativo: boolean;
  antecedenciaMinimaHoras: number | null;
  precisaSelecaoDeTipos: boolean;
};

export type CupomPainel = {
  id: string;
  codigo: string;
  produtoId: string;
  produtoNome: string;
  divulgadorNome: string;
  divulgadorContato: string | null;
  descricao: string | null;
  descontoPercentual: number;
  ativo: boolean;
};

export type RotaPainel = { id: string; dia: string; telefone: string; pedidos: number; criadaEm: string };
