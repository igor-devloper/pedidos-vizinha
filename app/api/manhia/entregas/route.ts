import { NextResponse } from "next/server";
import { z } from "zod";

import { isManhiaRequestAuthenticated } from "@/lib/admin-auth";
import { prisma } from "@/lib/db";
import { carregarRotasPainel } from "@/lib/painel/cadastros";
import { montarMensagensDaRota, podeIrParaRota } from "@/lib/painel/entregas";
import { orderParaPainel } from "@/lib/painel/pedidos";
import { normalizePhone } from "@/lib/pedidos";
import { criarPadronizador } from "@/lib/sabores-catalogo";
import { faltaMigracao, getCatalogoSabores } from "@/lib/sabores-service";
import { DATE_KEY_PATTERN } from "@/lib/site-config";
import { sendWhatsappText } from "@/lib/whatsapp";

export const maxDuration = 60;

const envioSchema = z.object({
  dia: z.string().regex(DATE_KEY_PATTERN),
  telefone: z.string(),
  pedidos: z.array(z.string().min(1)).min(1, "Escolha ao menos uma entrega.").max(200),
  salvarTelefone: z.boolean().optional(),
});

/** Manda para o WhatsApp do motoboy a lista de entregas de um dia. */
export async function POST(req: Request) {
  if (!isManhiaRequestAuthenticated(req)) {
    return NextResponse.json({ error: "Não autorizado." }, { status: 401 });
  }

  const payload = envioSchema.safeParse(await req.json().catch(() => null));
  if (!payload.success) {
    return NextResponse.json({ error: payload.error.issues[0]?.message ?? "Dados inválidos." }, { status: 400 });
  }
  const { dia, pedidos: ids, salvarTelefone } = payload.data;
  const telefone = normalizePhone(payload.data.telefone);
  if (!/^55\d{10,11}$/.test(telefone)) {
    return NextResponse.json({ error: "Informe o WhatsApp do motoboy com DDD." }, { status: 400 });
  }

  const [orders, catalogo] = await Promise.all([
    prisma.order.findMany({ where: { id: { in: ids } }, include: { items: true } }),
    getCatalogoSabores(),
  ]);
  const padrao = criarPadronizador(catalogo);
  const entregas = orders
    .map((order) => orderParaPainel(order, padrao))
    .filter((pedido) => pedido.dia === dia && podeIrParaRota(pedido));
  if (entregas.length !== new Set(ids).size) {
    return NextResponse.json(
      { error: "Alguma entrega mudou de dia ou de etapa. Atualize a página e confira a lista." },
      { status: 409 },
    );
  }

  const mensagens = montarMensagensDaRota(entregas, dia);
  let enviadas = 0;
  try {
    for (const mensagem of mensagens) {
      const resultado = await sendWhatsappText(telefone, mensagem);
      if (!resultado.ok) throw new Error("O WhatsApp da loja não confirmou o envio.");
      enviadas += 1;
    }
  } catch (error) {
    console.error("POST /api/manhia/entregas falha no envio", { dia, enviadas, total: mensagens.length, error });
    return NextResponse.json(
      {
        error: enviadas
          ? `Só ${enviadas} de ${mensagens.length} mensagens chegaram. Confira o WhatsApp da loja e envie de novo.`
          : "Não consegui enviar. Confira se o WhatsApp da loja está conectado e tente de novo.",
      },
      { status: 502 },
    );
  }

  // A lista já chegou: daqui para baixo é registro, e falhar não pode parecer que não enviou.
  const agora = new Date();
  const enviados = entregas.map((pedido) => pedido.id);
  const registros = await Promise.allSettled([
    // Quem já foi na lista não precisa do aviso avulso de "nova entrega".
    prisma.order.updateMany({ where: { id: { in: enviados }, notifiedCourierAt: null }, data: { notifiedCourierAt: agora } }),
    prisma.rotaMotoboy.create({ data: { dia, telefone, orderIds: enviados } }),
    salvarTelefone
      ? prisma.storeSettings.updateMany({ where: { id: "singleton" }, data: { motorcycleCourierPhone: telefone } })
      : null,
  ]);
  for (const registro of registros) {
    if (registro.status === "rejected" && !faltaMigracao(registro.reason)) {
      console.error("POST /api/manhia/entregas falha ao registrar", registro.reason);
    }
  }

  return NextResponse.json({ entregas: enviados.length, mensagens: mensagens.length, rotas: await carregarRotasPainel() });
}
