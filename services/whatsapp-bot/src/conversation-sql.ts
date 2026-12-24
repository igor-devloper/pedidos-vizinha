// Chaves de conversa e SQL da pausa, sem conexão com o banco (para dar para testar num Postgres local).

/** O mesmo contato pode chegar como "5583...@s.whatsapp.net" ou só dígitos; normaliza a chave. */
export function conversationKey(remoteJidOrNumber: string) {
  return remoteJidOrNumber.includes("@")
    ? remoteJidOrNumber
    : `${remoteJidOrNumber.replace(/\D/g, "")}@s.whatsapp.net`;
}

export function conversationKeys(remoteJids: Array<string | undefined>) {
  return [...new Set(remoteJids.filter((jid): jid is string => Boolean(jid)).map(conversationKey))];
}

// make_interval só aceita "hours" inteiro; com valor decimal o Postgres recusa a consulta. Por isso, segundos.
export const PAUSE_SQL = `INSERT INTO "wa_conversation" ("instance_id", "remote_jid", "paused_until", "pause_reason", "paused_by", "updated_at")
  SELECT $1::text, jid, now() + make_interval(secs => $3::double precision * 3600), $4::text, $5::text, now()
  FROM unnest($2::text[]) AS jid
  ON CONFLICT ("instance_id", "remote_jid") DO UPDATE SET
    "paused_until" = EXCLUDED."paused_until",
    "pause_reason" = EXCLUDED."pause_reason",
    "paused_by" = EXCLUDED."paused_by",
    "updated_at" = now()`;

/** Texto do evento gravado ao retomar: os lembretes procuram por ele. */
export const RESUMED_EVENT = "Bot retomado";

// Retomar solta também o outro identificador do mesmo contato (gravado no mesmo comando, mesmo horário).
export const RESUME_SQL = `UPDATE "wa_conversation" SET "paused_until" = NULL, "updated_at" = now()
  WHERE "instance_id" = $1::text AND ("remote_jid" = $2::text OR "paused_until" = (
    SELECT "paused_until" FROM "wa_conversation" WHERE "instance_id" = $1::text AND "remote_jid" = $2::text
  ))`;
