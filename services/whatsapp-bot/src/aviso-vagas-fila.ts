// Fila do aviso de vagas no banco. As regras (texto, dia, horário, estoque) ficam em aviso-vagas.ts.

import type { AgentProduct } from "./agent/cart.js";
import type { StoreInfo } from "./agent/site-api.js";
import { DIA_DO_AVISO, prepararAviso } from "./aviso-vagas.js";
import { conversationKey } from "./conversation-sql.js";
import { db } from "./db.js";
import { ensureWaSchema } from "./wa-schema.js";

type Campanha = { id: string; message: string; na_hora: boolean };
type Destino = { id: string; phone: string; instance_id: string; nome: string | null };

/** Quem já comprou, ou já voltou a falar depois que a lista foi feita, não recebe. */
const DISPENSAR_SQL = `
  UPDATE "WhatsappCampaignRecipient" r SET "status" = 'SKIPPED', "error" = motivo.texto, "updatedAt" = now() AT TIME ZONE 'UTC'
  FROM (
    SELECT x."id",
      CASE
        WHEN EXISTS (
          SELECT 1 FROM "WhatsappOrderDraft" d JOIN "Order" o
            ON o."id" = d."orderId" OR (length(d."phone") >= 10 AND right(regexp_replace(coalesce(o."customerPhone", ''), '\\D', '', 'g'), 8) = right(d."phone", 8))
          WHERE d."remoteJid" = x."phone" AND o."status" <> 'CANCELLED'
            AND (o."createdAt" >= x."createdAt" OR to_char(o."scheduledAt", 'YYYY-MM-DD') = $2::text)
        ) THEN 'Já tem pedido'
        WHEN EXISTS (
          SELECT 1 FROM "wa_message_log" m
          WHERE m."remote_jid" = x."phone" AND m."kind" = 'in' AND m."created_at" > x."createdAt" AT TIME ZONE 'UTC'
        ) THEN 'Já voltou a falar'
      END AS texto
    FROM "WhatsappCampaignRecipient" x WHERE x."campaignId" = $1::text AND x."status" = 'PENDING'
  ) motivo
  WHERE r."id" = motivo."id" AND r."status" = 'PENDING' AND motivo.texto IS NOT NULL`;

/** Próximo da fila. Com a Vizinha na conversa, ou conversa mexida há pouco, fica para depois. */
const PROXIMO_SQL = `
  UPDATE "WhatsappCampaignRecipient" SET "status" = 'PROCESSING', "updatedAt" = now() AT TIME ZONE 'UTC'
  WHERE "id" = (
    SELECT r."id" FROM "WhatsappCampaignRecipient" r
    WHERE r."campaignId" = $1::text AND r."status" = 'PENDING'
      AND EXISTS (SELECT 1 FROM "wa_message_log" m WHERE m."remote_jid" = r."phone")
      AND NOT EXISTS (SELECT 1 FROM "wa_conversation" c WHERE c."remote_jid" = r."phone" AND c."paused_until" > now())
      AND NOT EXISTS (SELECT 1 FROM "wa_message_log" m WHERE m."remote_jid" = r."phone" AND m."kind" IN ('in', 'out') AND m."created_at" > now() - interval '30 minutes')
    ORDER BY r."createdAt", r."id" LIMIT 1 FOR UPDATE SKIP LOCKED
  )
  RETURNING "id", "phone",
    (SELECT m."instance_id" FROM "wa_message_log" m WHERE m."remote_jid" = "WhatsappCampaignRecipient"."phone" ORDER BY m."id" DESC LIMIT 1) AS instance_id,
    (SELECT d."customerName" FROM "WhatsappOrderDraft" d WHERE d."remoteJid" = "WhatsappCampaignRecipient"."phone" AND d."customerName" IS NOT NULL ORDER BY d."updatedAt" DESC LIMIT 1) AS nome`;

type Dependencias = {
  info: () => Promise<StoreInfo>;
  catalogo: () => Promise<AgentProduct[]>;
  enviar: (instanceId: string, remoteJid: string, texto: string) => Promise<unknown>;
  agora?: Date;
};

/** Uma rodada: no máximo UMA mensagem, e só se o intervalo desde a última (de qualquer lista) já passou. */
export async function enviarProximoAviso({ info, catalogo, enviar, agora = new Date() }: Dependencias): Promise<boolean> {
  if (!db) return false;
  await ensureWaSchema();
  const { rows: campanhas } = await db.query<Campanha>(
    `SELECT "id", "message",
       (SELECT max(t."lastSentAt") FROM "WhatsappCampaign" t) AT TIME ZONE 'UTC' + make_interval(secs => "delaySeconds") <= now() AS na_hora
     FROM "WhatsappCampaign" WHERE "status" = 'ENVIANDO' ORDER BY "createdAt", "id"`,
  );
  if (!campanhas.length) return false;
  const [loja, produtos] = await Promise.all([info(), catalogo()]);
  const mudar = (id: string, status: string) =>
    db!.query(`UPDATE "WhatsappCampaign" SET "status" = $2::text, "updatedAt" = now() AT TIME ZONE 'UTC' WHERE "id" = $1::text AND "status" = 'ENVIANDO'`, [id, status]);

  for (const campanha of campanhas) {
    const preparo = prepararAviso(campanha.message, loja, produtos, agora);
    if (preparo.situacao === "encerrar") {
      await mudar(campanha.id, "STOPPED");
      continue;
    }
    await db.query(DISPENSAR_SQL, [campanha.id, DIA_DO_AVISO.exec(campanha.message)?.slice(1).join("-") ?? ""]);
    const { rows: [fila] } = await db.query<{ falta: boolean }>(
      `SELECT EXISTS (SELECT 1 FROM "WhatsappCampaignRecipient" WHERE "campaignId" = $1::text AND "status" = 'PENDING') AS falta`, [campanha.id],
    );
    if (!fila.falta) {
      await mudar(campanha.id, "COMPLETED");
      continue;
    }
    if (preparo.situacao !== "ok" || campanha.na_hora === false) continue;

    const { rows: [destino] } = await db.query<Destino>(PROXIMO_SQL, [campanha.id]);
    if (!destino) continue;
    const marcar = (status: string, erro: string | null = null) =>
      db!.query(
        `UPDATE "WhatsappCampaignRecipient" SET "status" = $2::text, "error" = $3::text,
           "sentAt" = CASE WHEN $2::text = 'SENT' THEN now() AT TIME ZONE 'UTC' END, "updatedAt" = now() AT TIME ZONE 'UTC' WHERE "id" = $1::text`,
        [destino.id, status, erro],
      );
    // Reserva a vez antes de enviar: dois processos (o bot reiniciando) nunca mandam dois avisos seguidos.
    const { rows: vez } = await db.query(
      `UPDATE "WhatsappCampaign" SET "lastSentAt" = now() AT TIME ZONE 'UTC'
       WHERE "id" = $1::text AND "status" = 'ENVIANDO' AND "lastSentAt" + make_interval(secs => "delaySeconds") <= now() AT TIME ZONE 'UTC' RETURNING 1`,
      [campanha.id],
    );
    if (!vez.length) {
      await marcar("PENDING");
      return false;
    }
    let saiu = true;
    try {
      await enviar(destino.instance_id, conversationKey(destino.phone), preparo.texto(destino.nome));
    } catch (error) {
      const motivo = error instanceof Error ? error.message : String(error);
      // Sem conexão nada saiu: volta para a fila. Outra falha é dúvida, e na dúvida não repete.
      if (/not connected|did not connect in time|closed before sending/i.test(motivo)) {
        await marcar("PENDING");
        throw error;
      }
      saiu = false;
      await marcar("FAILED", motivo.slice(0, 300));
    }
    if (saiu) await marcar("SENT");
    await db.query(
      `UPDATE "WhatsappCampaign" SET "lastSentAt" = now() AT TIME ZONE 'UTC', "updatedAt" = now() AT TIME ZONE 'UTC',
         "sent" = "sent" + $2::int, "failed" = "failed" + $3::int WHERE "id" = $1::text`,
      [campanha.id, saiu ? 1 : 0, saiu ? 0 : 1],
    );
    return saiu;
  }
  return false;
}
