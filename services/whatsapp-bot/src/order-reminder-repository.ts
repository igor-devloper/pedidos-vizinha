import { conversationKey, RESUMED_EVENT } from "./conversation-sql.js";
import { db } from "./db.js";
import type { DraftState } from "./agent/state.js";
import type { Reminder, ReminderCandidate, ReminderKind } from "./order-reminders.js";
import { ensureWaSchema } from "./wa-schema.js";

export type DueConversation = ReminderCandidate & { instanceId: string; remoteJid: string };

/**
 * Conversas paradas que podem receber lembrete. Datas do rascunho e do pedido são gravadas em UTC sem fuso,
 * por isso a conversão explícita. Ficam de fora: bot pausado, passadas para a Vizinha e paradas há mais de 24h.
 */
const CANDIDATES_SQL = `
  SELECT to_jsonb(d) AS draft,
         to_char(d."scheduledAt", 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS scheduled_at,
         o."id" AS order_id, o."code" AS order_code, o."chargedAmount"::float8 AS order_amount,
         o."createdAt" AT TIME ZONE 'UTC' AS order_created_at, o."pixQrCode" AS pix,
         o."pixExpirationDate" AT TIME ZONE 'UTC' AS pix_expires_at
  FROM "WhatsappOrderDraft" d
  LEFT JOIN "Order" o ON o."id" = d."orderId"
  WHERE d."status" NOT IN ('HANDOFF', 'ABANDONED', 'COMPLETED', 'AWAITING_SITE_ORDER')
    AND d."lastCustomerMessageAt" AT TIME ZONE 'UTC' BETWEEN now() - interval '24 hours' AND now() - make_interval(mins => $1::int)
    AND ((d."orderId" IS NULL AND d."items" <> '[]'::jsonb) OR o."status" = 'PENDING')
    AND NOT EXISTS (
      SELECT 1 FROM "wa_conversation" c
      WHERE c."instance_id" = d."instanceId" AND c."paused_until" > now()
        AND c."remote_jid" IN (d."remoteJid", d."phone" || '@s.whatsapp.net')
    )
    -- Já fez outro pedido (pelo site ou pela Vizinha) depois de parar aqui.
    AND NOT EXISTS (
      SELECT 1 FROM "Order" other
      WHERE length(d."phone") >= 10
        AND right(regexp_replace(coalesce(other."customerPhone", ''), '\\D', '', 'g'), 8) = right(d."phone", 8)
        AND other."id" IS DISTINCT FROM d."orderId"
        AND other."createdAt" >= d."createdAt" AND other."createdAt" AT TIME ZONE 'UTC' > now() - interval '24 hours'
    )
  ORDER BY d."lastCustomerMessageAt" DESC
  LIMIT 100`;

export async function listIdleConversations(minIdleMinutes: number, checkoutUrl: (orderId: string) => string): Promise<DueConversation[]> {
  if (!db) return [];
  await ensureWaSchema();
  const { rows } = await db.query<{
    draft: DraftState & { instanceId: string; remoteJid: string };
    scheduled_at: string | null; order_id: string | null; order_code: string | null; order_amount: number | null;
    order_created_at: Date | null; pix: string | null; pix_expires_at: Date | null;
  }>(CANDIDATES_SQL, [minIdleMinutes]);

  const found: DueConversation[] = [];
  for (const row of rows) {
    const { instanceId, remoteJid } = row.draft;
    const keys = [...new Set([conversationKey(remoteJid), ...(row.draft.phone ? [conversationKey(row.draft.phone)] : [])])];
    const [messages, sent, resumed] = await Promise.all([
      db.query<{ kind: "in" | "out"; content: string; created_at: Date }>(
        `SELECT "kind", "content", "created_at" FROM "wa_message_log"
         WHERE "instance_id" = $1::text AND "remote_jid" = ANY($2::text[]) AND "kind" IN ('in', 'out')
         ORDER BY "id" DESC LIMIT 40`,
        [instanceId, keys],
      ),
      db.query<{ kind: ReminderKind; anchor: string; step: number; sent_at: Date }>(
        `SELECT "kind", "anchor", "step", "sent_at" FROM "wa_order_reminder"
         WHERE "draft_id" = $1::text AND "sent_at" > now() - interval '24 hours'`,
        [row.draft.id],
      ),
      db.query<{ created_at: Date }>(
        `SELECT "created_at" FROM "wa_message_log"
         WHERE "instance_id" = $1::text AND "remote_jid" = ANY($2::text[]) AND "kind" = 'event' AND "content" = $3::text
         ORDER BY "id" DESC LIMIT 1`,
        [instanceId, keys, RESUMED_EVENT],
      ),
    ]);
    found.push({
      instanceId,
      remoteJid,
      draft: { ...row.draft, scheduledAt: row.scheduled_at },
      order: row.order_id && row.order_created_at
        ? {
            id: row.order_id,
            code: row.order_code || row.order_id.slice(0, 8).toUpperCase(),
            amount: Number(row.order_amount),
            createdAt: row.order_created_at,
            pix: row.pix,
            pixExpiresAt: row.pix_expires_at,
            checkoutUrl: row.pix ? null : checkoutUrl(row.order_id),
          }
        : null,
      messages: messages.rows.reverse().map((message) => ({ kind: message.kind, content: message.content, createdAt: message.created_at })),
      resumedAt: resumed.rows[0]?.created_at ?? null,
      sent: sent.rows.map((item) => ({ kind: item.kind, anchor: item.anchor, step: item.step, sentAt: item.sent_at })),
    });
  }
  return found;
}

type ReminderKey = Pick<Reminder, "anchor" | "step"> & { kind: ReminderKind | "pronto" };

/** Reserva o lembrete antes de enviar: dois processos nunca mandam o mesmo. */
export async function claimReminder(draftId: string, reminder: ReminderKey) {
  if (!db) return false;
  const { rows } = await db.query(
    `INSERT INTO "wa_order_reminder" ("draft_id", "anchor", "step", "kind") VALUES ($1::text, $2::text, $3::int, $4::text)
     ON CONFLICT DO NOTHING RETURNING 1`,
    [draftId, reminder.anchor, reminder.step, reminder.kind],
  );
  return rows.length > 0;
}

export async function releaseReminder(draftId: string, reminder: ReminderKey) {
  if (!db) return;
  await db.query(`DELETE FROM "wa_order_reminder" WHERE "draft_id" = $1::text AND "anchor" = $2::text AND "step" = $3::int`, [
    draftId, reminder.anchor, reminder.step,
  ]);
}

/** O cliente escreveu enquanto o lembrete era preparado? Aí quem responde é o atendimento. */
export async function hasNewerCustomerMessage(draftId: string, since: Date) {
  if (!db) return false;
  const { rows } = await db.query(
    `SELECT 1 FROM "WhatsappOrderDraft"
     WHERE "id" = $1::text AND "lastCustomerMessageAt" AT TIME ZONE 'UTC' > $2::timestamptz + interval '30 seconds'`,
    [draftId, since],
  );
  return rows.length > 0;
}
