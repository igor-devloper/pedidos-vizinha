import { conversationKey, conversationKeys, PAUSE_SQL, RESUME_SQL, RESUMED_EVENT } from "./conversation-sql.js";
import { db } from "./db.js";
import { logger } from "./logger.js";
import type { InboundMessageJob } from "./types.js";
import { ensureWaSchema } from "./wa-schema.js";

export type LogKind = "in" | "out" | "tool" | "event";

export type LoggedMessage = {
  id: string;
  kind: LogKind;
  content: string;
  meta: unknown;
  createdAt: string;
};

export type ConversationPause = {
  pausedUntil: string | null;
  reason: string | null;
  pausedBy: string | null;
};

export { conversationKey };

export async function logMessage(
  instanceId: string,
  remoteJid: string,
  kind: LogKind,
  content: string,
  meta?: unknown
) {
  if (!db) return;
  try {
    await ensureWaSchema();
    await db.query(
      `INSERT INTO "wa_message_log" ("instance_id", "remote_jid", "kind", "content", "meta")
       VALUES ($1::text, $2::text, $3::text, $4::text, $5::jsonb)`,
      [instanceId, conversationKey(remoteJid), kind, content.slice(0, 8000), meta === undefined ? null : JSON.stringify(meta)]
    );
  } catch (error) {
    // Log de conversa nunca pode derrubar o atendimento.
    logger.warn({ error }, "Failed to write conversation log");
  }
}

export async function getRecentMessages(instanceId: string, remoteJid: string, limit: number) {
  if (!db) return [] as LoggedMessage[];
  await ensureWaSchema();
  const { rows } = await db.query<{ id: string; kind: LogKind; content: string; meta: unknown; created_at: string }>(
    `SELECT * FROM (
       SELECT "id"::text AS id, "kind", "content", "meta", "created_at"::text AS created_at
       FROM "wa_message_log"
       WHERE "instance_id" = $1::text AND "remote_jid" = $2::text AND "kind" IN ('in', 'out')
       ORDER BY "id" DESC LIMIT $3::int
     ) recent ORDER BY id::bigint ASC`,
    [instanceId, conversationKey(remoteJid), limit]
  );
  return rows.map((row) => ({
    id: row.id,
    kind: row.kind,
    content: row.content,
    meta: row.meta,
    createdAt: row.created_at,
  }));
}

export async function getConversationLog(instanceId: string, remoteJid: string, limit = 200) {
  if (!db) return [] as LoggedMessage[];
  await ensureWaSchema();
  const { rows } = await db.query<{ id: string; kind: LogKind; content: string; meta: unknown; created_at: string }>(
    `SELECT * FROM (
       SELECT "id"::text AS id, "kind", "content", "meta", "created_at"::text AS created_at
       FROM "wa_message_log"
       WHERE "instance_id" = $1::text AND "remote_jid" = $2::text
       ORDER BY "id" DESC LIMIT $3::int
     ) recent ORDER BY id::bigint ASC`,
    [instanceId, conversationKey(remoteJid), limit]
  );
  return rows.map((row) => ({ id: row.id, kind: row.kind, content: row.content, meta: row.meta, createdAt: row.created_at }));
}

export async function hasOutboundMessage(instanceId: string, remoteJid: string) {
  if (!db) return false;
  await ensureWaSchema();
  const { rows } = await db.query(
    `SELECT 1 FROM "wa_message_log"
     WHERE "instance_id" = $1::text AND "remote_jid" = $2::text AND "kind" = 'out' LIMIT 1`,
    [instanceId, conversationKey(remoteJid)]
  );
  return rows.length > 0;
}

/** Mensagens recentes de clientes sem nenhuma resposta depois, fora das conversas pausadas. Da mais antiga para a mais nova. */
export async function listUnansweredMessages(instanceId: string, maxAgeSeconds: number): Promise<InboundMessageJob[]> {
  if (!db) return [];
  await ensureWaSchema();
  const { rows } = await db.query<{ remote_jid: string; content: string; meta: { messageId?: string; mediaKind?: "audio" | "image" } | null; created_at: Date; phone: string | null }>(
    `SELECT l."remote_jid", l."content", l."meta", l."created_at", d."phone"
     FROM "wa_message_log" l
     LEFT JOIN "WhatsappOrderDraft" d ON d."instanceId" = l."instance_id" AND d."remoteJid" = l."remote_jid"
     WHERE l."instance_id" = $1::text AND l."kind" = 'in' AND l."created_at" > now() - make_interval(secs => $2::double precision)
       AND NOT EXISTS (SELECT 1 FROM "wa_message_log" o WHERE o."instance_id" = l."instance_id" AND o."remote_jid" = l."remote_jid"
                       AND o."kind" = 'out' AND o."id" > l."id")
       AND NOT EXISTS (SELECT 1 FROM "wa_conversation" c WHERE c."instance_id" = l."instance_id" AND c."paused_until" > now()
                       AND c."remote_jid" IN (l."remote_jid", d."phone" || '@s.whatsapp.net'))
     ORDER BY l."id"`,
    [instanceId, maxAgeSeconds]
  );
  return rows.map((row) => ({
    instanceId,
    remoteJid: row.remote_jid,
    remoteJidAlt: row.phone && !row.remote_jid.startsWith(row.phone) ? `${row.phone}@s.whatsapp.net` : undefined,
    phoneNumber: row.phone || undefined,
    text: row.content,
    originalText: row.content,
    mediaKind: row.meta?.mediaKind,
    messageId: row.meta?.messageId ?? "",
    receivedAt: row.created_at.toISOString(),
  }));
}

/** O bot mandou uma mensagem com este texto nos últimos dias? */
export async function sentRecently(instanceId: string, remoteJid: string, text: string, days: number) {
  if (!db) return false;
  await ensureWaSchema();
  const { rows } = await db.query(
    `SELECT 1 FROM "wa_message_log"
     WHERE "instance_id" = $1::text AND "remote_jid" = $2::text AND "kind" = 'out'
       AND strpos("content", $3::text) > 0 AND "created_at" > now() - make_interval(days => $4::int) LIMIT 1`,
    [instanceId, conversationKey(remoteJid), text, days]
  );
  return rows.length > 0;
}

/**
 * Devolve a pausa em vigor, ou null se o bot pode responder. O WhatsApp identifica o mesmo contato por
 * telefone ou por "@lid": passe todos os identificadores conhecidos.
 */
export async function getActivePause(instanceId: string, ...remoteJids: Array<string | undefined>): Promise<ConversationPause | null> {
  if (!db) return null;
  await ensureWaSchema();
  const { rows } = await db.query<{ paused_until: string | null; pause_reason: string | null; paused_by: string | null }>(
    `SELECT "paused_until"::text AS paused_until, "pause_reason", "paused_by"
     FROM "wa_conversation"
     WHERE "instance_id" = $1::text AND "remote_jid" = ANY($2::text[]) AND "paused_until" > now()
     ORDER BY "paused_until" DESC LIMIT 1`,
    [instanceId, conversationKeys(remoteJids)]
  );
  const row = rows[0];
  return row ? { pausedUntil: row.paused_until, reason: row.pause_reason, pausedBy: row.paused_by } : null;
}

export async function pauseConversation(
  instanceId: string,
  remoteJid: string,
  hours: number,
  reason: string,
  pausedBy: "owner" | "agent" | "panel",
  alternateJid?: string
) {
  if (!db) return;
  await ensureWaSchema();
  await db.query(PAUSE_SQL, [instanceId, conversationKeys([remoteJid, alternateJid]), hours, reason.slice(0, 500), pausedBy]);
  await logMessage(instanceId, remoteJid, "event", `Bot pausado por ${hours}h (${pausedBy}): ${reason}`);
}

export async function resumeConversation(instanceId: string, remoteJid: string) {
  if (!db) return;
  await ensureWaSchema();
  await db.query(RESUME_SQL, [instanceId, conversationKey(remoteJid)]);
  await logMessage(instanceId, remoteJid, "event", RESUMED_EVENT);
}

/** A mensagem já está no histórico como enviada pelo bot? (vale mesmo depois de reiniciar) */
export async function isLoggedMessage(instanceId: string, messageId: string) {
  if (!db || !messageId) return false;
  await ensureWaSchema();
  const { rows } = await db.query(
    `SELECT 1 FROM "wa_message_log"
     WHERE "instance_id" = $1::text AND "kind" = 'out' AND "meta"->>'messageId' = $2::text
       AND "created_at" > now() - interval '1 day' LIMIT 1`,
    [instanceId, messageId]
  );
  return rows.length > 0;
}

/** Entre os identificadores do contato, aquele em que o cliente conversa (onde o histórico está). */
export async function findConversationJid(instanceId: string, remoteJid: string, alternateJid?: string) {
  if (!db || !alternateJid) return remoteJid;
  await ensureWaSchema();
  const { rows } = await db.query<{ remote_jid: string }>(
    `SELECT "remote_jid" FROM "wa_message_log"
     WHERE "instance_id" = $1::text AND "remote_jid" = ANY($2::text[]) AND "kind" = 'in'
     ORDER BY "id" DESC LIMIT 1`,
    [instanceId, conversationKeys([remoteJid, alternateJid])]
  );
  return rows[0]?.remote_jid ?? remoteJid;
}

/** Marca a mensagem como vista. Falso se já tinha sido processada (idempotência entre reinícios). */
export async function markMessageSeen(instanceId: string, messageId: string) {
  if (!db || !messageId) return true;
  try {
    await ensureWaSchema();
    const { rows } = await db.query(
      `INSERT INTO "wa_inbound_seen" ("instance_id", "message_id") VALUES ($1::text, $2::text)
       ON CONFLICT DO NOTHING RETURNING 1`,
      [instanceId, messageId]
    );
    return rows.length > 0;
  } catch (error) {
    logger.warn({ error }, "Failed to persist inbound idempotency key; falling back to memory only");
    return true;
  }
}

export async function pruneOldRecords() {
  if (!db) return;
  await ensureWaSchema();
  await db.query(`DELETE FROM "wa_inbound_seen" WHERE "seen_at" < now() - interval '3 days'`);
  await db.query(`DELETE FROM "wa_order_reminder" WHERE "sent_at" < now() - interval '30 days'`);
  await db.query(`DELETE FROM "wa_message_log" WHERE "created_at" < now() - interval '90 days'`);
}

export type ConversationSummary = {
  instanceId: string;
  remoteJid: string;
  lastAt: string;
  lastKind: LogKind;
  lastContent: string;
  pausedUntil: string | null;
  pauseReason: string | null;
  customerName: string | null;
  phone: string | null;
  draftStatus: string | null;
  draftStage: string | null;
  itemCount: number;
};

export async function listConversations(limit = 60): Promise<ConversationSummary[]> {
  if (!db) return [];
  await ensureWaSchema();
  const { rows } = await db.query<{
    instance_id: string;
    remote_jid: string;
    last_at: string;
    last_kind: LogKind;
    last_content: string;
    paused_until: string | null;
    pause_reason: string | null;
    customer_name: string | null;
    phone: string | null;
    draft_status: string | null;
    draft_stage: string | null;
    item_count: number | null;
  }>(
    `SELECT l."instance_id", l."remote_jid", l."created_at"::text AS last_at, l."kind" AS last_kind, l."content" AS last_content,
            CASE WHEN c."paused_until" > now() THEN c."paused_until"::text END AS paused_until, c."pause_reason",
            d."customerName" AS customer_name, d."phone", d."status" AS draft_status, d."stage" AS draft_stage,
            CASE WHEN d."items" IS NULL THEN NULL ELSE jsonb_array_length(d."items") END AS item_count
     FROM (
       SELECT DISTINCT ON ("instance_id", "remote_jid") *
       FROM "wa_message_log" WHERE "kind" IN ('in', 'out')
       ORDER BY "instance_id", "remote_jid", "id" DESC
     ) l
     LEFT JOIN "wa_conversation" c ON c."instance_id" = l."instance_id" AND c."remote_jid" = l."remote_jid"
     LEFT JOIN "WhatsappOrderDraft" d ON d."instanceId" = l."instance_id" AND d."remoteJid" = l."remote_jid"
     ORDER BY l."id" DESC
     LIMIT $1::int`,
    [limit]
  );
  return rows.map((row) => ({
    instanceId: row.instance_id,
    remoteJid: row.remote_jid,
    lastAt: row.last_at,
    lastKind: row.last_kind,
    lastContent: row.last_content,
    pausedUntil: row.paused_until,
    pauseReason: row.pause_reason,
    customerName: row.customer_name,
    phone: row.phone,
    draftStatus: row.draft_status,
    draftStage: row.draft_stage,
    itemCount: row.item_count ?? 0,
  }));
}
