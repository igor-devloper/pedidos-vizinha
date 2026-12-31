import { db } from "./db.js";
import { READY_REMINDER_MAX_MINUTES, READY_REMINDER_MINUTES, type ReadyOrder } from "./pedido-pronto.js";
import { ensureWaSchema } from "./wa-schema.js";

/**
 * Pedidos prontos, avisados há 15 minutos ou mais e ainda não entregues. Fica de fora quem respondeu depois do
 * aviso ou está falando com a Vizinha. O cliente pode estar no "@lid": o rascunho liga o "@lid" ao telefone.
 */
const SQL = `
  SELECT o."id", coalesce(o."code", upper(left(o."id", 10))) AS code, o."customerName", o."customerPhone", o."fulfillmentType",
         to_char(o."scheduledAt", 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS scheduled_at,
         o."notificadoProntoClienteAt" AT TIME ZONE 'UTC' AS notified_at,
         CASE WHEN o."saldoPagoAt" IS NULL AND o."saldoInitPoint" IS NOT NULL THEN o."saldoTotalCobrado"::float8 END AS balance
  FROM "Order" o
  WHERE o."status" = 'READY' AND length(regexp_replace(coalesce(o."customerPhone", ''), '\\D', '', 'g')) >= 10
    AND o."notificadoProntoClienteAt" AT TIME ZONE 'UTC'
        BETWEEN $1::timestamptz - make_interval(mins => $2::int) AND $1::timestamptz - make_interval(mins => $3::int)
    AND NOT EXISTS (SELECT 1 FROM "wa_order_reminder" r WHERE r."draft_id" = 'pedido:' || o."id" AND r."kind" = 'pronto'
                    AND r."anchor" = to_char(o."notificadoProntoClienteAt", 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
    AND NOT EXISTS (
      SELECT 1 FROM "wa_message_log" m
      WHERE m."created_at" > o."notificadoProntoClienteAt" AT TIME ZONE 'UTC'
        AND (m."kind" = 'in' OR m."content" LIKE '[Vizinha]%')
        AND ((m."remote_jid" LIKE '%@s.whatsapp.net'
              AND right(split_part(m."remote_jid", '@', 1), 8) = right(regexp_replace(o."customerPhone", '\\D', '', 'g'), 8))
          OR m."remote_jid" IN (SELECT d."remoteJid" FROM "WhatsappOrderDraft" d
              WHERE length(d."phone") >= 10 AND right(d."phone", 8) = right(regexp_replace(o."customerPhone", '\\D', '', 'g'), 8)))
    )
  ORDER BY o."notificadoProntoClienteAt" LIMIT 20`;

export async function listReadyOrders(balanceUrl: (orderId: string) => string, now: Date): Promise<ReadyOrder[]> {
  if (!db) return [];
  await ensureWaSchema();
  const { rows } = await db.query<{
    id: string; code: string; customerName: string | null; customerPhone: string; fulfillmentType: string;
    scheduled_at: string | null; notified_at: Date; balance: number | null;
  }>(SQL, [now, READY_REMINDER_MAX_MINUTES, READY_REMINDER_MINUTES]);
  return rows.map((row) => ({
    id: row.id,
    code: row.code,
    customerName: row.customerName,
    customerPhone: localToInternational(row.customerPhone),
    fulfillmentType: row.fulfillmentType,
    scheduledAt: row.scheduled_at ? new Date(row.scheduled_at) : null,
    notifiedAt: row.notified_at,
    balance: row.balance && row.balance > 0 ? { amount: row.balance, url: balanceUrl(row.id) } : null,
  }));
}

/** O site grava "(83) 98888-7777"; o WhatsApp precisa do 55 na frente. */
function localToInternational(phone: string) {
  const digits = phone.replace(/\D/g, "");
  return digits.length === 10 || digits.length === 11 ? `55${digits}` : digits;
}
