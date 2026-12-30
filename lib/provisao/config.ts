import { createHash, timingSafeEqual } from "crypto";

import { prisma } from "@/lib/db";
import { esconderChave, normalizarChave, TIPOS_CHAVE, type TipoChave } from "@/lib/provisao/chave";
import { EM_ABERTO, ErroProvisao } from "@/lib/provisao/envio";
import { envioConfigurado } from "@/lib/provisao/mercado-pago";

const ERROS_ATE_BLOQUEAR = 5;
const BLOQUEIO_MS = 15 * 60_000;
export const LIMITE_MAXIMO = 5000;

const senhaDaProvisao = () => process.env.PROVISAO_PASSWORD?.trim() || "";
const resumo = (texto: string) => createHash("sha256").update(texto).digest();

const carregarConfig = () => prisma.provisaoConfig.upsert({ where: { id: "singleton" }, update: {}, create: { id: "singleton" } });

/** Senha própria: quem só tem a do painel não consegue mudar para onde o dinheiro vai. */
export async function exigirSenha(senha: unknown) {
  const certa = senhaDaProvisao();
  if (certa.length < 8) throw new ErroProvisao("A senha da provisão ainda não foi criada (mínimo de 8 letras ou números).");
  if (certa === process.env.MANHIA_ACCESS_PASSWORD?.trim()) throw new ErroProvisao("A senha da provisão precisa ser diferente da senha do painel.");
  const { senhaBloqueadaAte } = await carregarConfig();
  if (senhaBloqueadaAte) {
    if (senhaBloqueadaAte > new Date()) throw new ErroProvisao("Muitas senhas erradas. Espere 15 minutos.");
    await prisma.provisaoConfig.updateMany({ where: { id: "singleton", senhaBloqueadaAte }, data: { senhaErros: 0, senhaBloqueadaAte: null } });
  }
  // Conta a tentativa antes de comparar: várias ao mesmo tempo não passam do limite.
  const { count } = await prisma.provisaoConfig.updateMany({
    where: { id: "singleton", senhaErros: { lt: ERROS_ATE_BLOQUEAR } },
    data: { senhaErros: { increment: 1 } },
  });
  if (count && typeof senha === "string" && timingSafeEqual(resumo(senha.trim()), resumo(certa))) {
    await prisma.provisaoConfig.update({ where: { id: "singleton" }, data: { senhaErros: 0 } });
    return;
  }
  await prisma.provisaoConfig.updateMany({
    where: { id: "singleton", senhaErros: { gte: ERROS_ATE_BLOQUEAR }, senhaBloqueadaAte: null },
    data: { senhaBloqueadaAte: new Date(Date.now() + BLOQUEIO_MS) },
  });
  throw new ErroProvisao("Senha da provisão errada.");
}

const chaveTestada = async (chave: string | null) =>
  Boolean(chave && (await prisma.provisaoEnvio.findFirst({ where: { chave, status: "CONCLUIDO", origem: { not: "MANUAL" } }, select: { id: true } })));

export async function situacaoDaProvisao() {
  const [config, envios] = await Promise.all([carregarConfig(), prisma.provisaoEnvio.findMany({ orderBy: { createdAt: "desc" }, take: 10 })]);
  return {
    ativo: config.ativo,
    tipoChave: config.tipoChave as TipoChave | null,
    chave: config.chave ? esconderChave(config.chave) : null,
    horario: config.horario,
    limite: Number(config.limite),
    testada: await chaveTestada(config.chave),
    falta: { senha: senhaDaProvisao().length < 8, mercadoPago: !envioConfigurado() },
    emAberto: envios.some((envio) => EM_ABERTO.includes(envio.status)),
    envios: envios.map((envio) => ({
      id: envio.id,
      origem: envio.origem,
      valor: Number(envio.valor),
      chave: envio.chave ? esconderChave(envio.chave) : null,
      status: envio.status,
      motivo: envio.motivo,
      em: envio.createdAt.toISOString(),
    })),
  };
}

export type SituacaoProvisao = Awaited<ReturnType<typeof situacaoDaProvisao>>;

/** Mudar a chave desliga o envio até um Pix de teste chegar na chave nova. */
export async function salvarConfig(dados: { tipoChave?: unknown; chave?: unknown; horario?: unknown; limite?: unknown }) {
  const atual = await carregarConfig();
  const horario = String(dados.horario ?? atual.horario);
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(horario)) throw new ErroProvisao("Escolha um horário válido.");
  const limite = Number(dados.limite ?? atual.limite);
  if (!Number.isFinite(limite) || limite < 1 || limite > LIMITE_MAXIMO) throw new ErroProvisao(`O limite por dia vai de R$ 1 a R$ ${LIMITE_MAXIMO}.`);

  let destino: { tipoChave: string; chave: string; ativo?: boolean } | null = null;
  if (typeof dados.chave === "string" && dados.chave.trim()) {
    const tipo = TIPOS_CHAVE.find((item) => item === dados.tipoChave);
    const chave = tipo ? normalizarChave(tipo, dados.chave) : null;
    if (!tipo || !chave) throw new ErroProvisao("Essa chave Pix não é válida para o tipo escolhido.");
    destino = { tipoChave: tipo, chave, ...(chave === atual.chave ? {} : { ativo: false }) };
  }
  if (!destino && !atual.chave) throw new ErroProvisao("Escreva a chave Pix.");
  await prisma.provisaoConfig.update({ where: { id: "singleton" }, data: { horario, limite, ...destino } });
}

export async function ligar() {
  const config = await carregarConfig();
  if (!envioConfigurado()) throw new ErroProvisao("Falta a chave de segurança do Mercado Pago.");
  if (!(await chaveTestada(config.chave))) throw new ErroProvisao("Envie primeiro o Pix de teste e espere ele chegar.");
  // Só liga se a chave ainda for a que foi testada.
  await prisma.provisaoConfig.updateMany({ where: { id: "singleton", chave: config.chave }, data: { ativo: true } });
}

export const desligar = async () => {
  await carregarConfig();
  await prisma.provisaoConfig.update({ where: { id: "singleton" }, data: { ativo: false } });
};
