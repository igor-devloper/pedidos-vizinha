export const TIPOS_CHAVE = ["CPF", "CNPJ", "EMAIL", "PHONE", "PIX_CODE"] as const;
export type TipoChave = (typeof TIPOS_CHAVE)[number];

function digitosCertos(digitos: string, tamanho: number, pesos: (posicao: number, total: number) => number) {
  if (digitos.length !== tamanho || /^(\d)\1+$/.test(digitos)) return false;
  return [tamanho - 2, tamanho - 1].every((total) => {
    const soma = [...digitos.slice(0, total)].reduce((parcial, digito, i) => parcial + Number(digito) * pesos(i, total), 0);
    const resto = (soma * 10) % 11 % 10;
    return resto === Number(digitos[total]);
  });
}

/** Chave no formato que o Mercado Pago pede, ou `null` se não for válida para o tipo. */
export function normalizarChave(tipo: TipoChave, texto: string): string | null {
  const limpo = texto.trim();
  const digitos = limpo.replace(/\D/g, "");
  switch (tipo) {
    case "CPF":
      return digitosCertos(digitos, 11, (i, total) => total + 1 - i) ? digitos.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, "$1.$2.$3-$4") : null;
    case "CNPJ":
      return digitosCertos(digitos, 14, (i, total) => ((total - 1 - i) % 8) + 2)
        ? digitos.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, "$1.$2.$3/$4-$5")
        : null;
    case "EMAIL":
      return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(limpo) && limpo.length <= 77 ? limpo.toLowerCase() : null;
    case "PHONE": {
      const local = digitos.length > 11 && digitos.startsWith("55") ? digitos.slice(2) : digitos;
      return /^[1-9]{2}9?\d{8}$/.test(local) ? `+55${local}` : null;
    }
    case "PIX_CODE":
      return /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(limpo) ? limpo.toLowerCase() : null;
  }
}

/** Para mostrar na tela e no WhatsApp: dá para reconhecer, não dá para copiar. */
export function esconderChave(chave: string) {
  if (chave.includes("@")) {
    const [nome, dominio] = chave.split("@");
    return `${nome.slice(0, 2)}•••@${dominio}`;
  }
  return `•••${chave.replace(/[^0-9a-z]/gi, "").slice(-4)}`;
}
