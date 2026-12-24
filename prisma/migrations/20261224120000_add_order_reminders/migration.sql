-- Lembretes já enviados a quem parou no meio do pedido. O bot também cria esta tabela ao iniciar.
CREATE TABLE IF NOT EXISTS "wa_order_reminder" (
    "draft_id" TEXT NOT NULL,
    "anchor" TEXT NOT NULL,
    "step" INTEGER NOT NULL,
    "kind" TEXT NOT NULL,
    "sent_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "wa_order_reminder_pkey" PRIMARY KEY ("draft_id", "anchor", "step")
);
