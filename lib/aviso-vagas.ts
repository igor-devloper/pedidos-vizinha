import { prisma } from "@/lib/db";

/** Aviso para quem ouviu "encerrado". Quem envia é o bot, um por vez: services/whatsapp-bot/src/aviso-vagas-fila.ts */
export type AvisoVagas = { situacao: "AGUARDANDO" | "ENVIANDO"; faltam: number };

const ABERTAS = ["AGUARDANDO_ESTOQUE", "ENVIANDO"];

export async function lerAvisoVagas(): Promise<AvisoVagas | null> {
  const campanhas = await prisma.whatsappCampaign.findMany({
    where: { status: { in: ABERTAS } },
    select: { status: true, _count: { select: { recipients: { where: { status: { in: ["PENDING", "PROCESSING"] } } } } } },
  });
  if (!campanhas.length) return null;
  return {
    situacao: campanhas.some((campanha) => campanha.status === "ENVIANDO") ? "ENVIANDO" : "AGUARDANDO",
    faltam: campanhas.reduce((total, campanha) => total + campanha._count.recipients, 0),
  };
}

/** Estoque salvo: libera a fila. O intervalo conta a partir de agora, então dá tempo de corrigir ou cancelar. */
export async function liberarAvisoVagas() {
  await prisma.whatsappCampaign.updateMany({ where: { status: "AGUARDANDO_ESTOQUE" }, data: { status: "ENVIANDO", lastSentAt: new Date() } });
}

export async function cancelarAvisoVagas() {
  await prisma.whatsappCampaign.updateMany({ where: { status: { in: ABERTAS } }, data: { status: "PAUSADA" } });
}
