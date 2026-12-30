// Aviso para quem ouviu "encerrado" e agora tem vaga. Usa as tabelas de campanha do painel:
//   AGUARDANDO_ESTOQUE  lista pronta, nada sai
//   ENVIANDO            o painel liberou ao salvar o estoque; o bot manda um por vez, no intervalo da campanha
//   PAUSADA             a Vizinha parou pelo painel
// A mensagem aceita {ola}, {dia:AAAA-MM-DD} (obrigatório: sem o dia não há o que conferir) e {sabores}.

import { dayStatus, hasCalendar } from "./agent/calendar.js";
import { applyStock, type AgentProduct } from "./agent/cart.js";
import { addDays, localParts } from "./agent/dates.js";
import type { StoreInfo } from "./agent/site-api.js";
import { flavorKey, isFlavorUnavailable, productFlavorNames } from "./flavor-availability.js";

const HORA_INICIO = 8;
const HORA_FIM = 22;
/** Perto de fechar não adianta mais convidar. */
const HORAS_ANTES_DE_FECHAR = 2;
/** Meio cento com dois sabores leva 25 de cada: menos que isso não se oferece. */
const MINIMO_LIVRE = 25;
export const DIA_DO_AVISO = /\{dia:(\d{4})-(\d{2})-(\d{2})\}/;

export type Preparo = { situacao: "ok"; texto: (nome: string | null) => string } | { situacao: "esperar" | "encerrar" };

/** Decide, com a agenda e o estoque deste instante, se o aviso ainda é verdade. */
export function prepararAviso(modelo: string, info: StoreInfo, catalogo: AgentProduct[], agora: Date): Preparo {
  const achado = DIA_DO_AVISO.exec(modelo);
  if (!achado) return { situacao: "encerrar" };
  const dia = { year: Number(achado[1]), month: Number(achado[2]), day: Number(achado[3]) };
  const local = localParts(agora);
  const chave = (data: typeof dia) => data.year * 10_000 + data.month * 100 + data.day;
  if (chave(dia) < chave(local)) return { situacao: "encerrar" };
  if (!hasCalendar(info) || local.hour < HORA_INICIO || local.hour >= HORA_FIM) return { situacao: "esperar" };

  const status = dayStatus(info, dia, agora);
  const hoje = chave(dia) === chave(local);
  if (hoje && status.closeHour !== null && local.hour >= status.closeHour - HORAS_ANTES_DE_FECHAR) return { situacao: "encerrar" };
  if (!status.open || !info.estoque) return { situacao: "esperar" };

  const livres = info.estoque.livres;
  const sabores = new Map<string, string>();
  for (const produto of applyStock(catalogo, info.estoque)) {
    for (const nome of productFlavorNames(produto)) {
      if (!isFlavorUnavailable(nome, produto.saboresIndisponiveis ?? []) && (livres[flavorKey(nome)] ?? 0) >= MINIMO_LIVRE) sabores.set(flavorKey(nome), nome);
    }
  }
  if (!sabores.size) return { situacao: "esperar" };

  const amanha = chave(dia) === chave(addDays({ year: local.year, month: local.month, day: local.day }, 1));
  const data = `${achado[3]}/${achado[2]}`;
  const quando = hoje ? `hoje, ${data}` : amanha ? `amanhã, ${data}` : `o dia ${data}`;
  const lista = [...sabores.values()].map((nome) => `• ${nome}`).join("\n");
  return {
    situacao: "ok",
    texto: (nome) => {
      const primeiro = nome?.trim().split(/\s+/)[0];
      return modelo
        .replace("{ola}", () => (primeiro ? `Oi, ${primeiro}! 😊` : "Oi! 😊"))
        .replace(DIA_DO_AVISO, () => quando)
        .replace("{sabores}", () => lista);
    },
  };
}
