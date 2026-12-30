import { randomUUID } from "crypto";

import { Prisma, type ProvisaoEnvio } from "@prisma/client";

import { getBusinessDateKey } from "@/lib/business-hours";
import { prisma } from "@/lib/db";
import { CAMPOS_VALORES_ORDER, CAMPOS_VALORES_PEDIDO, valoresDoOrder, valoresDoPedido } from "@/lib/painel/pedidos";
import { formatCurrency } from "@/lib/pedidos";
import { esconderChave, type TipoChave } from "@/lib/provisao/chave";
import { consultarTransacao, criarPayout, envioConfigurado, montarCorpo, type Situacao } from "@/lib/provisao/mercado-pago";
import { BUSINESS_INFO } from "@/lib/site-config";
import { sendWhatsappText } from "@/lib/whatsapp";

// Pix da provisão. A regra que manda em tudo: na dúvida, NÃO enviar de novo.
// O valor sai da conta "pendente" antes de falar com o Mercado Pago e só volta quando há certeza de que o Pix não saiu.
// Sem certeza, o envio fica em VERIFICAR, trava os próximos e espera uma pessoa olhar o extrato.

type Item = { chave: string; valor: number };
type Tx = Prisma.TransactionClient;

export const EM_ABERTO = ["ENVIANDO", "PROCESSANDO", "VERIFICAR"];
/** O Mercado Pago não envia menos que isso. */
export const MINIMO = 1;
const MINUTO = 60_000;
/** Tempo para a primeira chamada terminar antes de outra rodada repetir o mesmo pedido. */
const ESPERA_REPETIR = 3 * MINUTO;
/** Depois disso não dá para confiar que o Mercado Pago ainda reconhece a repetição. */
const PRAZO_REPETIR = 60 * MINUTO;
const PRAZO_CONCLUIR = 48 * 60 * MINUTO;

export class ErroProvisao extends Error {}

const centavos = (valor: number) => Number(valor.toFixed(2));
const somar = (itens: Item[]) => centavos(itens.reduce((soma, item) => soma + item.valor, 0));

const relogio = new Intl.DateTimeFormat("en-GB", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

/** Pega dos pedidos mais antigos até completar `ate`. */
export function separarItens(pendentes: Item[], ate = Infinity): Item[] {
  const itens: Item[] = [];
  let falta = ate;
  for (const { chave, valor } of pendentes) {
    const parte = centavos(Math.min(valor, falta));
    if (parte <= 0) continue;
    itens.push({ chave, valor: parte });
    falta = centavos(falta - parte);
  }
  return itens;
}

async function pendentes(tx: Tx): Promise<Item[]> {
  const orders = await tx.order.findMany({ where: { provisionAmount: { gt: 0 } }, orderBy: { createdAt: "asc" }, select: CAMPOS_VALORES_ORDER });
  const pedidos = await tx.pedido.findMany({ where: { provisionAmount: { gt: 0 } }, orderBy: { createdAt: "asc" }, select: CAMPOS_VALORES_PEDIDO });
  return [
    ...pedidos.map((pedido) => ({ chave: `s:${pedido.id}`, valor: valoresDoPedido(pedido).provisao.pendente })),
    ...orders.map((order) => ({ chave: `c:${order.id}`, valor: valoresDoOrder(order).provisao.pendente })),
  ].filter((item) => item.valor > 0);
}

async function mudarTransferido(tx: Tx, itens: Item[], sinal: 1 | -1) {
  for (const { chave, valor } of itens) {
    const id = chave.slice(2);
    const data = { provisionTransferred: { increment: centavos(valor * sinal) } };
    if (chave.startsWith("c:")) await tx.order.updateMany({ where: { id }, data });
    else await tx.pedido.updateMany({ where: { id }, data });
  }
}

/** Um de cada vez, em qualquer servidor: quem chega depois já enxerga o envio do primeiro. */
const comTrava = <T>(fazer: (tx: Tx) => Promise<T>) =>
  prisma.$transaction(
    async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(7461230)`;
      return fazer(tx);
    },
    { timeout: 30_000, maxWait: 10_000 },
  );

/** "Já transferi": a pessoa fez por fora. Só registra. */
export function registrarTransferenciaManual() {
  return comTrava(async (tx) => {
    const itens = await pendentes(tx);
    if (!itens.length) throw new ErroProvisao("Não há provisão pendente.");
    await mudarTransferido(tx, itens, 1);
    const agora = new Date();
    return tx.provisaoEnvio.create({ data: { origem: "MANUAL", valor: somar(itens), status: "CONCLUIDO", itens, concluidoEm: agora, avisadoEm: agora } });
  });
}

async function reservar(origem: "AUTOMATICO" | "PAINEL" | "TESTE", agora: Date) {
  return comTrava(async (tx) => {
    const config = await tx.provisaoConfig.findUnique({ where: { id: "singleton" } });
    if (!config?.chave || !config.tipoChave) throw new ErroProvisao("Cadastre a chave Pix primeiro.");
    const automatico = origem === "AUTOMATICO";
    const dia = getBusinessDateKey(agora);
    if (automatico && (!config.ativo || (await tx.provisaoEnvio.findUnique({ where: { dia } })))) return null;
    if (await tx.provisaoEnvio.findFirst({ where: { status: { in: EM_ABERTO } } })) {
      if (automatico) return null;
      throw new ErroProvisao("Já existe um envio em andamento. Espere ele terminar.");
    }

    if (origem === "TESTE" && (await tx.provisaoEnvio.findFirst({ where: { chave: config.chave, status: "CONCLUIDO", origem: { not: "MANUAL" } } }))) {
      throw new ErroProvisao("Esta chave já foi testada.");
    }

    const itens = separarItens(await pendentes(tx), origem === "TESTE" ? MINIMO : undefined);
    const valor = somar(itens);
    if (valor < MINIMO) {
      if (automatico) return null;
      throw new ErroProvisao(`O Mercado Pago só envia a partir de ${formatCurrency(MINIMO)}. Há ${formatCurrency(valor)} pendentes.`);
    }

    const recentes = await tx.provisaoEnvio.findMany({
      where: { origem: { not: "MANUAL" }, status: { in: [...EM_ABERTO, "CONCLUIDO"] }, createdAt: { gte: new Date(agora.getTime() - 24 * 60 * MINUTO) } },
      select: { valor: true, createdAt: true },
    });
    const hoje = recentes.filter((envio) => getBusinessDateKey(envio.createdAt) === dia).reduce((soma, envio) => soma + Number(envio.valor), 0);
    const base = { id: randomUUID(), origem, dia: automatico ? dia : null, valor, tipoChave: config.tipoChave, chave: config.chave, createdAt: agora };
    if (hoje + valor > Number(config.limite) + 0.001) {
      const motivo = `Passa do limite de ${formatCurrency(Number(config.limite))} por dia.`;
      if (!automatico) throw new ErroProvisao(motivo);
      await tx.provisaoEnvio.create({ data: { ...base, status: "BLOQUEADO", motivo } });
      return null;
    }

    await mudarTransferido(tx, itens, 1);
    return tx.provisaoEnvio.create({
      data: { ...base, status: "ENVIANDO", itens, tentativas: 1, corpo: montarCorpo({ ...base, tipoChave: config.tipoChave as TipoChave, chave: config.chave }) },
    });
  });
}

/** Fecha o envio. Quem chega depois (outra rodada, outro servidor) não mexe em nada. */
function fechar(id: string, saiu: boolean, motivo: string | null) {
  return prisma.$transaction(async (tx) => {
    const { count } = await tx.provisaoEnvio.updateMany({
      where: { id, status: { in: EM_ABERTO } },
      data: { status: saiu ? "CONCLUIDO" : "FALHOU", motivo, concluidoEm: new Date(), avisadoEm: null },
    });
    if (count === 0 || saiu) return count > 0;
    const envio = await tx.provisaoEnvio.findUniqueOrThrow({ where: { id } });
    await mudarTransferido(tx, envio.itens as Item[], -1);
    return true;
  }, { timeout: 30_000 });
}

const pedirConferencia = (id: string, motivo: string) =>
  prisma.provisaoEnvio.updateMany({ where: { id, status: { in: ["ENVIANDO", "PROCESSANDO"] } }, data: { status: "VERIFICAR", motivo, avisadoEm: null } });

async function chamarMercadoPago(envio: ProvisaoEnvio) {
  const resposta = await criarPayout(envio.corpo!, envio.id);
  if (resposta.tipo === "aceito") {
    await prisma.provisaoEnvio.updateMany({
      where: { id: envio.id, status: "ENVIANDO" },
      data: { status: "PROCESSANDO", payoutId: resposta.payoutId, transacaoId: resposta.transacaoId, motivo: null },
    });
  } else if (resposta.tipo === "recusado") {
    // Recusa numa repetição não prova nada: a primeira chamada pode ter sido aceita sem a resposta chegar.
    if (envio.tentativas <= 1) await fechar(envio.id, false, resposta.motivo);
    else await pedirConferencia(envio.id, "O Mercado Pago não confirmou se o Pix saiu.");
  } else {
    await prisma.provisaoEnvio.updateMany({ where: { id: envio.id, status: "ENVIANDO" }, data: { motivo: resposta.motivo } });
  }
}

export async function enviarProvisao(origem: "AUTOMATICO" | "PAINEL" | "TESTE", agora = new Date()) {
  if (!envioConfigurado()) throw new ErroProvisao("Falta a chave de segurança do Mercado Pago.");
  const envio = await reservar(origem, agora);
  if (!envio) return null;
  await chamarMercadoPago(envio);
  await conferirEmAberto(agora);
  return prisma.provisaoEnvio.findUniqueOrThrow({ where: { id: envio.id } });
}

async function aplicarSituacao(envio: ProvisaoEnvio, situacao: Situacao, agora: Date) {
  if (situacao.tipo === "concluido") await fechar(envio.id, true, null);
  else if (situacao.tipo === "falhou") await fechar(envio.id, false, situacao.motivo);
  else if (situacao.tipo === "duvida") await pedirConferencia(envio.id, situacao.motivo);
  else if (agora.getTime() - envio.createdAt.getTime() > PRAZO_CONCLUIR) await pedirConferencia(envio.id, "O Mercado Pago ainda não confirmou o Pix.");
}

export async function conferirEmAberto(agora = new Date()) {
  for (const envio of await prisma.provisaoEnvio.findMany({ where: { status: { in: EM_ABERTO } } })) {
    if (envio.payoutId && envio.transacaoId) {
      await aplicarSituacao(envio, await consultarTransacao(envio.payoutId, envio.transacaoId), agora);
      continue;
    }
    if (envio.status !== "ENVIANDO" || agora.getTime() - envio.updatedAt.getTime() < ESPERA_REPETIR) continue;
    if (agora.getTime() - envio.createdAt.getTime() > PRAZO_REPETIR || envio.tentativas >= 5) {
      await pedirConferencia(envio.id, "O Mercado Pago não confirmou se o Pix saiu.");
      continue;
    }
    // Mesmo corpo e mesma chave de repetição: se o primeiro foi aceito, o Mercado Pago não cria outro.
    const { count } = await prisma.provisaoEnvio.updateMany({
      where: { id: envio.id, status: "ENVIANDO", tentativas: envio.tentativas },
      data: { tentativas: envio.tentativas + 1 },
    });
    if (count) await chamarMercadoPago({ ...envio, tentativas: envio.tentativas + 1 });
  }
}

/** A pessoa olhou o extrato e disse o que aconteceu. */
export async function resolverEnvio(id: string, saiu: boolean) {
  const envio = await prisma.provisaoEnvio.findUnique({ where: { id } });
  if (envio?.status !== "VERIFICAR") throw new ErroProvisao("Este envio não está esperando conferência.");
  await fechar(id, saiu, saiu ? "Conferido no extrato: saiu." : "Conferido no extrato: não saiu.");
  await prisma.provisaoEnvio.update({ where: { id }, data: { avisadoEm: new Date() } });
}

export function textoDoAviso(envio: Pick<ProvisaoEnvio, "status" | "valor" | "chave" | "motivo">) {
  const valor = formatCurrency(Number(envio.valor));
  const chave = envio.chave ? esconderChave(envio.chave) : "";
  if (envio.status === "CONCLUIDO") return `✅ *Provisão enviada*\n\nPix de ${valor} para a chave ${chave}.`;
  if (envio.status === "VERIFICAR") {
    return `⚠️ *Confira o Pix da provisão*\n\nNão deu para saber se o Pix de ${valor} para a chave ${chave} saiu. ${envio.motivo ?? ""}\n\nOlhe o extrato do Mercado Pago e responda no painel, em Análise. Nenhum outro Pix sai antes disso.`;
  }
  return `❌ *A provisão não foi enviada*\n\nPix de ${valor}: ${envio.motivo ?? "o Mercado Pago recusou."}\n\nO valor continua pendente no painel.`;
}

async function avisarLoja(agora: Date) {
  const envios = await prisma.provisaoEnvio.findMany({
    where: { avisadoEm: null, status: { in: ["CONCLUIDO", "FALHOU", "VERIFICAR", "BLOQUEADO"] }, updatedAt: { gte: new Date(agora.getTime() - 24 * 60 * MINUTO) } },
  });
  for (const envio of envios) {
    const { count } = await prisma.provisaoEnvio.updateMany({ where: { id: envio.id, status: envio.status, avisadoEm: null }, data: { avisadoEm: agora } });
    if (!count) continue;
    try {
      if (!(await sendWhatsappText(BUSINESS_INFO.ownerPhone, textoDoAviso(envio))).ok) throw new Error("não confirmado");
    } catch (error) {
      console.error("Aviso da provisão não saiu", { envioId: envio.id, error });
      await prisma.provisaoEnvio.updateMany({ where: { id: envio.id, status: envio.status }, data: { avisadoEm: null } });
    }
  }
}

/** Chamada a cada poucos minutos pelo bot e quando o painel abre. Repetir não faz mal. */
export async function rodadaDaProvisao(agora = new Date()) {
  await conferirEmAberto(agora);
  const config = await prisma.provisaoConfig.findUnique({ where: { id: "singleton" } });
  if (config?.ativo && envioConfigurado() && relogio.format(agora) >= config.horario) {
    const jaFoi = await prisma.provisaoEnvio.findUnique({ where: { dia: getBusinessDateKey(agora) }, select: { id: true } });
    if (!jaFoi) await enviarProvisao("AUTOMATICO", agora);
  }
  await avisarLoja(agora);
}
