/** Nome oficial do produto principal da casa: o cliente escolhe quantos salgados e quais. */
export const NOME_CENTO = "Cento de salgados";

/**
 * O cento já teve vários cadastros ("Meio Cento Tradicional", "Cento/meio de fritos ou de forno"...).
 * No painel todos viram um nome só; a quantidade de salgados aparece do lado.
 */
export function nomeDoProduto(nomeNaVenda: string) {
  const nome = nomeNaVenda.trim();
  return /\bcento\b/i.test(nome) && !/combo/i.test(nome) ? NOME_CENTO : nome;
}

/** "Cento de salgados · 100 un" ou, para o que é vendido por porção, "2x Salgadinhos · 60 un". */
export function resumoDoItem(item: { nome: string; quantidade: number; unidades: number }) {
  const porcoes = item.quantidade > 1 && item.unidades > item.quantidade ? `${item.quantidade}x ` : "";
  return { titulo: `${porcoes}${item.nome}`, unidades: `${item.unidades} un` };
}
