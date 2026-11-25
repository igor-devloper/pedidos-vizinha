import { prisma } from "@/lib/db";
import { parseImageDataUrl } from "@/lib/product-image";

const ONE_YEAR = 60 * 60 * 24 * 365;

export async function GET(
  _req: Request,
  context: { params: Promise<{ id: string; versao: string }> }
) {
  const { id, versao } = await context.params;
  const produto = await prisma.produto.findUnique({
    where: { id },
    select: { imagemBase64: true, updatedAt: true },
  });
  const image = produto ? parseImageDataUrl(produto.imagemBase64) : null;

  if (!produto || !image) {
    return new Response("Imagem não encontrada.", { status: 404, headers: { "Cache-Control": "no-store" } });
  }

  // So o endereco da versao atual pode ficar guardado por muito tempo.
  const isCurrent = versao === String(produto.updatedAt.getTime());

  return new Response(new Uint8Array(image.bytes), {
    headers: {
      "Content-Type": image.contentType,
      "Content-Length": String(image.bytes.length),
      "Cache-Control": isCurrent
        ? `public, max-age=${ONE_YEAR}, s-maxage=${ONE_YEAR}, immutable`
        : "public, max-age=60, s-maxage=60",
      "X-Content-Type-Options": "nosniff",
      // Impede que um SVG enviado como foto execute codigo se for aberto direto.
      "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
    },
  });
}
