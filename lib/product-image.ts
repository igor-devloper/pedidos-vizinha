/**
 * A foto do produto fica no banco em base64. Ela NAO deve ir embutida em paginas ou
 * respostas de API: isso repetia a mesma foto varias vezes e gerava centenas de GB de
 * Fast Origin Transfer. Consulte o produto com `omit: { imagemBase64: true }` e use o
 * endereco abaixo, que o navegador e a CDN guardam em cache.
 */
export function productImageUrl(produto: { id: string; updatedAt: Date }) {
  // A versao muda quando o produto e editado, entao a foto nova ganha um endereco novo.
  return `/api/produtos/${produto.id}/imagem/${produto.updatedAt.getTime()}`;
}

export function parseImageDataUrl(value: string) {
  const match = /^data:(image\/[a-z0-9.+-]+);base64,/i.exec(value);
  if (!match) return null;
  const bytes = Buffer.from(value.slice(match[0].length), "base64");
  return bytes.length > 0 ? { contentType: match[1].toLowerCase(), bytes } : null;
}
